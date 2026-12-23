//! Ajosave Ajo Contract
//!
//! A trustless rotating savings circle (Ajo/Esusu) on Stellar Soroban.
//!
//! ## Lifecycle
//! 1. `initialize` — admin sets up the circle parameters
//! 2. `join`       — members join by locking their first contribution
//! 3. `contribute` — members pay each cycle
//! 4. `payout`     — admin triggers rotation payout after cycle time
//! 5. Circle completes when all members have received their payout
//!
//! ## Storage Optimization
//! - Instance storage: Core circle configuration (survives entire contract lifetime)
//! - Temporary storage: Contribution tracking (cleared when circle completes)
//! - Persistent storage: Packed per-member records (reputation, counts, suspension)

#![no_std]

use soroban_sdk::{
    contract, contractimpl, contracterror, contracttype, panic_with_error, token, vec, Address, BytesN, Env, Symbol,
    Vec,
};

// ─── Schema version ───────────────────────────────────────────────────────────
/// Bump this constant whenever the storage layout changes in a new deployment.
/// `migrate()` uses it to gate and sequence migration logic.
const STORAGE_VERSION: u32 = 3;

// ─── TTL Configuration ────────────────────────────────────────────────────────
const DAY_IN_LEDGERS: u32 = 17280;
const INSTANCE_BUMP_AMOUNT: u32 = 7 * DAY_IN_LEDGERS;
const INSTANCE_LIFETIME_THRESHOLD: u32 = DAY_IN_LEDGERS;
const PERSISTENT_BUMP_AMOUNT: u32 = 30 * DAY_IN_LEDGERS;
const PERSISTENT_LIFETIME_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const TEMP_LIFETIME_THRESHOLD: u32 = DAY_IN_LEDGERS;
/// Minimum TTL for instance storage accepted by `set_ttl_config`.
const MIN_TTL_EXTEND_TO: u32 = DAY_IN_LEDGERS;

// ─── Missed contribution policy ───────────────────────────────────────────────
/// Default number of missed cycles tolerated before a member is suspended.
const DEFAULT_MAX_MISSED: u32 = 1;
/// Reinstatement penalty per missed cycle, in basis points of the
/// contribution amount (issue #446). 1000 bps = 10%.
const REINSTATEMENT_PENALTY_BPS: i128 = 1_000;
/// Lifetime of a pending multi-sig payout approval (issue #448).
const PAYOUT_APPROVAL_EXPIRY_SECS: u64 = 172_800; // 48 hours

// ─── Upgrade governance ───────────────────────────────────────────────────────
/// Minimum delay (seconds) between `propose_upgrade` and a matching `upgrade`
/// call taking effect. Gives circle members visibility/time to react (e.g.
/// exit) before new contract logic goes live, instead of an admin being able
/// to swap the WASM instantly and unilaterally.
const UPGRADE_TIMELOCK_SECS: u64 = 172_800; // 48 hours

/// How long a guardian `emergency_pause` lasts without multi-sig confirmation
/// via `pause` before it lapses automatically (issue #452).
pub const EMERGENCY_PAUSE_TTL_SECS: u64 = 86_400; // 24 hours

// ─── Interval bounds (issue #48) ──────────────────────────────────────────────
/// Minimum seconds between payouts (1 day, issue #451). A shorter cycle would
/// let payouts fire every few seconds and drain the pot faster than members
/// can react, so `initialize` rejects anything below this with
/// `Error::InvalidCycleInterval`.
pub const MIN_REALISTIC_CYCLE_INTERVAL_SECS: u64 = 86_400;
/// Maximum seconds between payouts (365 days). Bounds `timestamp + interval`
/// far below `u64::MAX` so payout scheduling can never overflow.
pub const MAX_CYCLE_INTERVAL_SECS: u64 = 365 * 24 * 60 * 60;

// ─── Errors ───────────────────────────────────────────────────────────────────

/// Typed contract errors.
///
/// Using `contracterror` lets callers distinguish error conditions via the
/// Soroban RPC status code rather than parsing panic strings.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The token used in `contribute` or `join` does not match the issuer
    /// (admin) address stored at initialisation.  This prevents a malicious
    /// actor from substituting a look-alike token contract.
    InvalidTokenIssuer = 1,
    /// State-changing circle operations are disabled while the admin pause is active.
    CirclePaused = 2,
    /// `cycle_interval_secs` is below `MIN_REALISTIC_CYCLE_INTERVAL_SECS` or
    /// above `MAX_CYCLE_INTERVAL_SECS`.
    InvalidCycleInterval = 3,
    /// `pause` was not approved by enough multi-sig pause signers.
    InsufficientApprovals = 4,
    /// The recipient's token balance did not increase by exactly the pot amount.
    PayoutAmountMismatch = 5,
}

// ─── Storage keys ─────────────────────────────────────────────────────────────

/// Storage key classification for optimization:
/// - Instance: Core configuration (admin, token, amounts, members list, payout order)
///   Survives entire contract lifetime, extended via TTL bumping
/// - Temporary: Per-cycle contribution tracking, cleared on circle completion
///   Lower ledger fees as they expire automatically after TTL
/// - Persistent: Member reputation (cross-contract lifetime data)
#[contracttype]
pub enum DataKey {
    // ─── Instance storage (core circle configuration) ────────────────────────────
    Admin,
    PendingAdmin,
    PendingUpgradeHash,
    PendingUpgradeTime,
    Token,
    /// Expected issuer (admin) of the USDC token contract stored at init (issue #245).
    ExpectedIssuer,
    ContributionAmount,
    MaxMembers,
    CycleIntervalSecs,
    Members,
    PayoutOrder,
    CurrentCycle,
    NextPayoutTime,
    Completed,
    Paused,
    /// Expiry timestamp of an unconfirmed guardian emergency pause (issue #452).
    PauseExpiresAt,
    /// M-of-N signers allowed to approve `pause` (defaults to `[admin]`).
    PauseSigners,
    /// Number of `PauseSigners` approvals `pause` requires (defaults to 1).
    PauseThreshold,
    /// Single key allowed to call `emergency_pause`.
    Guardian,
    StorageVersion,
    TtlThreshold,
    TtlExtendTo,
    /// Certificate contract used to mint soul-bound completion certificates.
    CertificateContract,
    /// Circle identifier forwarded to the certificate contract.
    CircleId,

    // ─── Temporary storage (per-cycle, cleared after completion) ─────────────────
    Contributions(Address, u32), // (member, cycle) → bool

    // ─── Persistent storage (member reputation, survives upgrades) ────────────────
    MemberReputation(Address),
    TotalCirclesCompleted(Address),
    OnTimeContributions(Address),
    TotalContributions(Address),

    // ─── Reentrancy guard (issue #264) - instance storage ────────────────────────
    PayoutLock,

    // ─── Missed contribution policy (issue #50) ──────────────────────────────────
    MaxMissedContributions,          // instance: allowed misses before suspension
    MissedContributions(Address),    // persistent (legacy v1): lifetime missed count
    Suspended(Address),              // instance (legacy v1): member suspended flag

    // ─── Packed per-member state (storage v2, issue #254; v3, issue #447) ────────
    MemberStats(Address),            // persistent: all per-member state in one entry

    // ─── Multi-sig payout policy (issue #448) - instance storage ────────────────
    PayoutThreshold,                 // i128: pots above this need M-of-N approval
    PayoutSigners,                   // Vec<Address>: N approvers
    PayoutRequiredSigs,              // u32: M
    PayoutApproval(u32),             // cycle → PendingPayoutApproval
}

/// Pending M-of-N approval for a large payout (issue #448).
#[contracttype]
#[derive(Clone)]
pub struct PendingPayoutApproval {
    pub approvers: Vec<Address>,
    pub expires_at: u64,
}

/// Storage v2 layout of `MemberStats`, kept only so `migrate()` can decode
/// existing entries when upgrading to v3.
#[contracttype]
#[derive(Clone)]
pub struct MemberStatsV2 {
    pub reputation: u32,
    pub circles_completed: u32,
    pub on_time_contributions: u32,
    pub total_contributions: u32,
    pub missed_contributions: u32,
    pub suspended: bool,
}

/// Packed per-member persistent state (storage v2, issue #254).
///
/// Replaces five separate per-member ledger entries (`MemberReputation`,
/// `TotalCirclesCompleted`, `OnTimeContributions`, `TotalContributions`,
/// `MissedContributions`) and the per-member instance `Suspended` flag with
/// a single persistent entry per member: 5 ledger entries → 1, and the
/// instance entry no longer grows with suspension flags. Same values, same
/// public API as storage v1.
/// Snapshot of circle state for off-chain indexers (see `get_circle_state`).
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct CircleState {
    /// One of `forming`, `active`, `paused`, `completed`.
    pub status: Symbol,
    pub current_cycle: u32,
    pub total_members: u32,
    pub joined_members: u32,
    pub next_payout_at: u64,
    pub admin: Address,
    pub token: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct MemberStats {
    pub reputation: u32,
    pub circles_completed: u32,
    pub on_time_contributions: u32,
    pub total_contributions: u32,
    pub missed_contributions: u32,
    pub suspended: bool,
    /// Last cycle the member paid for (storage v3, issue #447). Replaces the
    /// temporary-storage read used as the duplicate-contribution guard.
    pub last_cycle: u32,
    /// Missed cycles not yet paid back via `reinstate_member` (issue #446).
    pub unpaid_missed: u32,
}

impl MemberStats {
    fn zeroed() -> Self {
        MemberStats {
            reputation: 0,
            circles_completed: 0,
            on_time_contributions: 0,
            total_contributions: 0,
            missed_contributions: 0,
            suspended: false,
            last_cycle: 0,
            unpaid_missed: 0,
        }
    }
}

/// Typed per-member view returned by `get_member_state` (issue #465).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MemberState {
    pub joined: bool,
    pub contributions_paid: u32,
    pub payout_received: bool,
    pub suspended: bool,
    pub missed_cycles: u32,
}

// ─── Contract ─────────────────────────────────────────────────────────────────

#[contract]
pub struct AjoContract;

#[contractimpl]
impl AjoContract {
    // ── Initialisation ────────────────────────────────────────────────────────

    /// Initialize the circle.
    ///
    /// * `admin`               – address that controls admin operations
    /// * `token`               – USDC token contract address
    /// * `expected_issuer`     – expected issuer (admin) of the USDC token contract;
    ///                           used by `contribute` to reject look-alike tokens (issue #245)
    /// * `contribution_amount` – USDC amount per member per cycle (in stroops)
    /// * `max_members`         – total number of members (= total cycles)
    /// * `cycle_interval_secs` – seconds between payouts (e.g. 2592000 = 30 days)
    pub fn initialize(
        env: Env,
        admin: Address,
        token: Address,
        expected_issuer: Address,
        contribution_amount: i128,
        max_members: u32,
        cycle_interval_secs: u64,
    ) -> Result<(), Error> {
        Self::extend_instance_ttl(&env);
        if env.storage().instance().has(&DataKey::Admin) {
            panic!("already initialized");
        }
        if max_members < 2 || max_members > 20 {
            panic!("max_members must be between 2 and 20");
        }
        if contribution_amount <= 0 {
            panic!("contribution_amount must be positive");
        }
        if cycle_interval_secs < MIN_REALISTIC_CYCLE_INTERVAL_SECS
            || cycle_interval_secs > MAX_CYCLE_INTERVAL_SECS
        {
            return Err(Error::InvalidCycleInterval);
        }
        // The full pot must be representable.
        if contribution_amount.checked_mul(max_members as i128).is_none() {
            panic!("contribution_amount too large");
        }

        // ─── Address validation (issue #47) ───────────────────────────────────
        let this = env.current_contract_address();
        if admin == token {
            panic!("admin and token must differ");
        }
        if admin == this {
            panic!("admin cannot be the contract itself");
        }
        if token == this {
            panic!("token cannot be the contract itself");
        }

        admin.require_auth();

        // ─── Token issuer safeguard ────────────────────────────────────────────
        // `token` is admin-supplied and, once set here, can never be changed for
        // the lifetime of this circle (there is no `set_token`/update path).
        // Probe it with a standard SEP-41 read before persisting any state, so a
        // bad or non-token address fails atomically in this same call instead of
        // silently bricking the circle the first time `join`/`contribute`/`payout`
        // tries to move funds through it.
        token::Client::new(&env, &token).decimals();

        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::ExpectedIssuer, &expected_issuer);
        env.storage().instance().set(&DataKey::ContributionAmount, &contribution_amount);
        env.storage().instance().set(&DataKey::MaxMembers, &max_members);
        env.storage().instance().set(&DataKey::CycleIntervalSecs, &cycle_interval_secs);
        env.storage().instance().set(&DataKey::Members, &Vec::<Address>::new(&env));
        env.storage().instance().set(&DataKey::PayoutOrder, &Vec::<u32>::new(&env));
        env.storage().instance().set(&DataKey::CurrentCycle, &0u32);
        env.storage().instance().set(&DataKey::Paused, &false);
        env.storage().instance().set(&DataKey::Completed, &false);

        env.events().publish(
            (Symbol::new(&env, "initialized"),),
            (admin, max_members, contribution_amount),
        );
        Ok(())
    }

    // ── Member operations ─────────────────────────────────────────────────────

    /// Join the circle. Transfers the first contribution into the contract.
    pub fn join(env: Env, member: Address) -> Result<(), Error> {
        Self::extend_instance_ttl(&env);
        if Self::is_paused(&env) {
            return Err(Error::CirclePaused);
        }
        member.require_auth();

        let max_members: u32 = env.storage().instance().get(&DataKey::MaxMembers).expect("not initialized");
        let mut members: Vec<Address> = env.storage().instance().get(&DataKey::Members).expect("not initialized");
        let current_cycle: u32 = env.storage().instance().get(&DataKey::CurrentCycle).expect("not initialized");

        if current_cycle > 0 {
            panic!("circle already started");
        }
        if members.len() >= max_members {
            panic!("circle is full");
        }
        if members.contains(&member) {
            panic!("already a member");
        }

        let token: Address = env.storage().instance().get(&DataKey::Token).expect("not initialized");
        let amount: i128 = env.storage().instance().get(&DataKey::ContributionAmount).expect("not initialized");

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&member, &env.current_contract_address(), &amount);

        // Use temporary storage for contribution tracking (lower ledger fees)
        Self::set_temp_contribution(&env, &member, 1, true);
        let mut stats = Self::member_stats(&env, &member);
        stats.last_cycle = 1;
        Self::store_member_stats(&env, &member, &stats);

        members.push_back(member.clone());
        env.storage().instance().set(&DataKey::Members, &members);

        if members.len() == max_members {
            let interval: u64 = env.storage().instance().get(&DataKey::CycleIntervalSecs).expect("not initialized");
            let next_payout = Self::schedule_after(&env, interval);
            env.storage().instance().set(&DataKey::CurrentCycle, &1u32);
            env.storage().instance().set(&DataKey::NextPayoutTime, &next_payout);
            env.events().publish((Symbol::new(&env, "circle_started"),), (max_members, amount));
        }

        env.events().publish(
            (Symbol::new(&env, "member_joined"),),
            (member, amount),
        );
        Ok(())
    }

    /// Contribute for the current cycle.
    ///
    /// The caller must pass the exact `ContributionAmount`; the contract
    /// rejects any other value to prevent under- and over-contributions.
    pub fn contribute(env: Env, member: Address, amount: i128) -> Result<(), Error> {
        Self::extend_instance_ttl(&env);

        // Respect emergency pause
        let paused: bool = Self::is_paused(&env);
        if paused {
            return Err(Error::CirclePaused);
        }
        member.require_auth();

        let required: i128 = env.storage().instance().get(&DataKey::ContributionAmount).expect("not initialized");
        if amount != required {
            panic!("contribution amount must equal required amount");
        }

        let current_cycle: u32 = env.storage().instance().get(&DataKey::CurrentCycle).expect("not initialized");
        if current_cycle == 0 {
            panic!("circle not started yet");
        }

        let members: Vec<Address> = env.storage().instance().get(&DataKey::Members).expect("not initialized");
        if !members.contains(&member) {
            panic!("not a member");
        }
        // Packed per-member record (issue #447): one read covers the
        // suspension flag and the duplicate-contribution guard.
        let mut stats = Self::member_stats(&env, &member);
        if stats.suspended {
            panic!("member is suspended");
        }
        if stats.last_cycle == current_cycle {
            panic!("already contributed this cycle");
        }

        let token: Address = env.storage().instance().get(&DataKey::Token).expect("not initialized");

        // ── Issue #245: validate token issuer ────────────────────────────────
        // Compare the token contract's current admin (issuer) against the
        // expected_issuer stored at initialisation.  A look-alike token deployed
        // by a malicious actor will have a different admin and will be rejected.
        let expected_issuer: Address = env
            .storage()
            .instance()
            .get(&DataKey::ExpectedIssuer)
            .expect("not initialized");
        let actual_issuer = token::StellarAssetClient::new(&env, &token).admin();
        if actual_issuer != expected_issuer {
            panic!("InvalidTokenIssuer");
        }

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&member, &env.current_contract_address(), &amount);

        let next_payout_time: u64 = env.storage().instance().get(&DataKey::NextPayoutTime).expect("not initialized");
        let is_on_time = env.ledger().timestamp() < next_payout_time;

        // Single packed write (issue #447): counters, last_cycle and
        // reputation are updated together.
        if is_on_time {
            stats.on_time_contributions = stats.on_time_contributions.saturating_add(1);
        }
        stats.total_contributions = stats.total_contributions.saturating_add(1);
        stats.last_cycle = current_cycle;
        stats.reputation = Self::compute_reputation(&stats);
        Self::store_member_stats(&env, &member, &stats);

        env.events().publish(
            (Symbol::new(&env, "reputation_updated"),),
            (member.clone(), stats.reputation),
        );

        // Issue #444: the contract must always hold at least the funds owed.
        #[cfg(debug_assertions)]
        assert!(Self::check_invariants(env.clone()).2 >= 0, "invariant violated: locked funds shortfall");

        env.events().publish(
            (Symbol::new(&env, "contribution_made"),),
            (member, amount, current_cycle),
        );
        Ok(())
    }

    // ── Admin operations ──────────────────────────────────────────────────────

    /// Set payout order. Admin-only.
    pub fn set_payout_order(env: Env, order: Vec<u32>) {
        Self::require_not_paused(&env);
        let admin: Address = env.storage().instance().get(&DataKey::Admin).expect("not initialized");
        admin.require_auth();

        let current_cycle: u32 = env.storage().instance().get(&DataKey::CurrentCycle).expect("not initialized");
        if current_cycle > 0 {
            panic!("cannot set payout order after circle starts");
        }

        let max_members: u32 = env.storage().instance().get(&DataKey::MaxMembers).expect("not initialized");
        if order.len() != max_members {
            panic!("payout order length must equal max_members");
        }

        // ─── Permutation validation (issue #49) ───────────────────────────────
        // Every index in 0..max_members must appear exactly once so each member
        // is paid exactly once and no payout references a missing member.
        let mut seen: u32 = 0; // bitmask; max_members <= 20
        for idx in order.iter() {
            if idx >= max_members {
                panic!("payout order index out of range");
            }
            let bit = 1u32 << idx;
            if seen & bit != 0 {
                panic!("payout order contains duplicate index");
            }
            seen |= bit;
        }

        env.storage().instance().set(&DataKey::PayoutOrder, &order);
        env.events().publish((Symbol::new(&env, "PayoutOrderSet"),), (order,));
    }

    /// Trigger payout to the current cycle's recipient. Admin-only, callable after next_payout_time.
    ///
    /// # Security – Reentrancy Guard (issue #264)
    /// A `PayoutLock` flag is set at the start and cleared at the end.
    /// The contract follows checks-effects-interactions: all state mutations
    /// occur before the external token transfer.
    pub fn payout(env: Env) -> Result<(), Error> {
        Self::extend_instance_ttl(&env);

        // Respect emergency pause
        let paused: bool = Self::is_paused(&env);
        if paused {
            return Err(Error::CirclePaused);
        }

        // ─── Reentrancy guard ─────────────────────────────────────────────────
        let locked: bool = env.storage().instance().get(&DataKey::PayoutLock).unwrap_or(false);
        if locked {
            panic!("payout already in progress");
        }
        env.storage().instance().set(&DataKey::PayoutLock, &true);

        let admin: Address = env.storage().instance().get(&DataKey::Admin).expect("not initialized");
        admin.require_auth();

        let completed: bool = env.storage().instance().get(&DataKey::Completed).unwrap_or(false);
        if completed {
            panic!("circle already completed");
        }

        let current_cycle: u32 = env.storage().instance().get(&DataKey::CurrentCycle).expect("not initialized");
        if current_cycle == 0 {
            panic!("circle not started");
        }

        let max_members: u32 = env.storage().instance().get(&DataKey::MaxMembers).expect("not initialized");
        // Fuzz regression (#677): a corrupted/out-of-range cycle must never
        // reach `payout_order.get(current_cycle - 1)` or `current_cycle + 1`.
        if current_cycle > max_members {
            panic!("invalid cycle");
        }

        let next_payout_time: u64 = env.storage().instance().get(&DataKey::NextPayoutTime).expect("not initialized");
        if env.ledger().timestamp() < next_payout_time {
            panic!("payout time not reached");
        }

        let members: Vec<Address> = env.storage().instance().get(&DataKey::Members).expect("not initialized");

        for m in members.iter() {
            // Packed per-member record (issue #447) is the contribution flag.
            let paid: bool = Self::member_stats(&env, &m).last_cycle == current_cycle;
            if !paid {
                env.events().publish((Symbol::new(&env, "member_defaulted"),), (m.clone(), current_cycle));
                Self::record_missed_contribution(&env, &m, current_cycle);
            }
        }

        // Determine recipient from payout order (default: join order)
        let payout_order: Vec<u32> = {
            let stored: Vec<u32> = env
                .storage()
                .instance()
                .get(&DataKey::PayoutOrder)
                .unwrap_or(Vec::new(&env));
            if stored.is_empty() {
                let mut default_order = Vec::new(&env);
                for i in 0..max_members {
                    default_order.push_back(i);
                }
                default_order
            } else {
                stored
            }
        };

        let recipient_idx = payout_order.get(current_cycle - 1).expect("invalid cycle");
        let recipient = members.get(recipient_idx).expect("invalid member index");

        let token: Address = env.storage().instance().get(&DataKey::Token).expect("not initialized");
        let contribution: i128 = env.storage().instance().get(&DataKey::ContributionAmount).expect("not initialized");
        let pot = contribution
            .checked_mul(max_members as i128)
            .expect("pot overflow");
        Self::enforce_payout_multisig(&env, current_cycle, pot);

        // ─── Effects before external call ─────────────────────────────────────
        if current_cycle >= max_members {
            env.storage().instance().set(&DataKey::Completed, &true);
            // Clear temporary contribution entries to reduce ledger footprint
            Self::clear_temp_contributions(&env, &members, max_members);
            for member in members.iter() {
                let mut stats = Self::member_stats(&env, &member);
                stats.circles_completed = stats.circles_completed.saturating_add(1);
                Self::store_member_stats(&env, &member, &stats);
                Self::update_reputation(&env, &member);
            }
        } else {
            let interval: u64 = env.storage().instance().get(&DataKey::CycleIntervalSecs).expect("not initialized");
            env.storage().instance().set(&DataKey::CurrentCycle, &(current_cycle + 1));
            env.storage().instance().set(&DataKey::NextPayoutTime, &Self::schedule_after(&env, interval));
        }

        // ─── Interaction ──────────────────────────────────────────────────────
        let token_client = token::Client::new(&env, &token);
        let balance_before = token_client.balance(&recipient);
        token_client.transfer(&env.current_contract_address(), &recipient, &pot);
        if token_client.balance(&recipient) - balance_before != pot {
            env.storage().instance().set(&DataKey::PayoutLock, &false);
            return Err(Error::PayoutAmountMismatch);
        }

        env.storage().instance().set(&DataKey::PayoutLock, &false);

        // Issue #444: the contract must always hold at least the funds owed.
        #[cfg(debug_assertions)]
        assert!(Self::check_invariants(env.clone()).2 >= 0, "invariant violated: locked funds shortfall");

        env.events().publish(
            (Symbol::new(&env, "payout_sent"),),
            (recipient.clone(), pot, current_cycle)
        );
        if current_cycle >= max_members {
            Self::mint_certificates(&env, &members, max_members, pot);
            env.events().publish((Symbol::new(&env, "circle_completed"),), ());
        }
        Ok(())
    }

    /// Configure the certificate contract and circle id used to mint soul-bound
    /// completion certificates for every member when the circle completes. Admin-only.
    /// This contract must also be registered via `add_minter` on the certificate contract.
    pub fn set_certificate_config(env: Env, certificate_contract: Address, circle_id: BytesN<32>) {
        let admin: Address = env.storage().instance().get(&DataKey::Admin).expect("not initialized");
        admin.require_auth();
        env.storage().instance().set(&DataKey::CertificateContract, &certificate_contract);
        env.storage().instance().set(&DataKey::CircleId, &circle_id);
    }

    /// Internal: Calculate and update reputation score for a member
    /// Score is based on:
    /// - On-time contribution rate (70% weight)
    /// - Number of completed circles (30% weight)
    fn update_reputation(env: &Env, member: &Address) {
        let mut updated = Self::member_stats(env, member);
        let reputation = Self::compute_reputation(&updated);

        // Update the packed per-member entry and extend its TTL.
        updated.reputation = reputation;
        Self::store_member_stats(env, member, &updated);

        env.events().publish(
            (Symbol::new(&env, "reputation_updated"),),
            (member.clone(), reputation),
        );
    }

    /// Pure reputation score (0-100) from packed member stats.
    fn compute_reputation(stats: &MemberStats) -> u32 {
        let on_time: u32 = stats.on_time_contributions;
        let total: u32 = if stats.total_contributions > 0 {
            stats.total_contributions
        } else {
            1 // avoid division by zero
        };
        let circles_completed: u32 = stats.circles_completed;

        // On-time rate: 0-70 points. Use u64 intermediates so large counters
        // cannot overflow `on_time * 70` (fuzz regression #677).
        let on_time_score = if total > 0 {
            ((on_time as u64 * 70) / total as u64) as u32
        } else {
            0
        };

        // Completed circles: 0-30 points (capped at 10 circles)
        let circles_score = if circles_completed >= 10 {
            30
        } else {
            circles_completed * 3
        };

        on_time_score + circles_score
    }

    /// Read-only: get reputation score for a member (0-100)
    pub fn get_reputation(env: Env, member: Address) -> u32 {
        Self::extend_instance_ttl(&env);
        Self::member_stats(&env, &member).reputation
    }

    /// Read-only: get detailed reputation stats for a member
    pub fn get_reputation_stats(env: Env, member: Address) -> (u32, u32, u32, u32) {
        Self::extend_instance_ttl(&env);
        let stats = Self::member_stats(&env, &member);
        (
            stats.reputation,
            stats.circles_completed,
            stats.on_time_contributions,
            stats.total_contributions,
        )
    }

    /// Migrate storage layout after a contract upgrade. Admin-only.
    ///
    /// Call once immediately after `upgrade()` when the new WASM introduces
    /// storage layout changes. No-op if already at `STORAGE_VERSION`.
    ///
    /// Idempotent and resumable (issue #457): each step is gated on the stored
    /// `StorageVersion` and records its own version as soon as it finishes,
    /// so a re-run skips steps that already completed. `migrate` makes no
    /// cross-contract calls, so it cannot be re-entered.
    ///
    /// To add a future migration: bump `STORAGE_VERSION` and add an
    /// `if from < N { … }` block below that ends by storing `N`.
    /// See `contracts/ajo/STORAGE_LAYOUT.md`.
    pub fn migrate(env: Env) {
        Self::require_not_paused(&env);
        let admin: Address = env.storage().instance().get(&DataKey::Admin).expect("not initialized");
        admin.require_auth();

        let from: u32 = env
            .storage()
            .instance()
            .get(&DataKey::StorageVersion)
            .unwrap_or(0);

        if from >= STORAGE_VERSION {
            return;
        }

        // ── v0 → v1 ──────────────────────────────────────────────────────────
        // Ensure PayoutLock is initialised on contracts upgraded from v0.
        if from < 1 {
            if !env.storage().instance().has(&DataKey::PayoutLock) {
                env.storage().instance().set(&DataKey::PayoutLock, &false);
            }
            env.storage().instance().set(&DataKey::StorageVersion, &1u32);
        }

        // ── v1 → v2 (issue #254) ──────────────────────────────────────────────
        // Pack the five per-member persistent entries and the instance
        // `Suspended` flag into one `MemberStats` entry per member. Idempotent:
        // members that already have a packed entry are skipped.
        if from < 2 {
            let members: Vec<Address> = env
                .storage()
                .instance()
                .get(&DataKey::Members)
                .unwrap_or(Vec::new(&env));
            for member in members.iter() {
                if env.storage().persistent().has(&DataKey::MemberStats(member.clone())) {
                    continue;
                }

                let reputation: Option<u32> = env
                    .storage()
                    .persistent()
                    .get(&DataKey::MemberReputation(member.clone()));
                let circles_completed: Option<u32> = env
                    .storage()
                    .persistent()
                    .get(&DataKey::TotalCirclesCompleted(member.clone()));
                let on_time_contributions: Option<u32> = env
                    .storage()
                    .persistent()
                    .get(&DataKey::OnTimeContributions(member.clone()));
                let total_contributions: Option<u32> = env
                    .storage()
                    .persistent()
                    .get(&DataKey::TotalContributions(member.clone()));
                let missed_contributions: Option<u32> = env
                    .storage()
                    .persistent()
                    .get(&DataKey::MissedContributions(member.clone()));
                let suspended: bool = env
                    .storage()
                    .instance()
                    .get(&DataKey::Suspended(member.clone()))
                    .unwrap_or(false);

                let has_legacy = reputation.is_some()
                    || circles_completed.is_some