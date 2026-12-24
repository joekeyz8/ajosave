# Redis Data Model and TTL Strategy

> **Status:** Draft — **requires review by the backend lead** before this document is considered authoritative.
> **Last updated:** 2025-01-01
> **Owner:** Backend team

This document describes every Redis key pattern used by the backend, including the value type, TTL, and owning service for each. It also defines the key naming convention and explains which keys are safe to delete manually and which are not.

Redis is used for **ephemeral, reconstructible state only**. No key in Redis is the source of truth for durable business data — that lives in Postgres. However, deleting some keys while the system is running can cause user-visible incidents (e.g. bypassing rate limits, releasing a payout lock mid-transaction, or revoking a circuit breaker's protection). Read the [Safe to delete](#safe-to-delete-manually) section carefully before running `DEL`, `FLUSHDB`, or `FLUSHALL`.

---

## Key Naming Convention

All keys follow the pattern:

```
<namespace>:<scope>[:<identifier>...]
```

- **Lowercase**, colon-separated segments.
- The **first segment is the namespace**, which identifies the owning subsystem and determines the TTL policy.
- Identifiers are appended in a fixed order (e.g. IP before endpoint, resource type before resource id).
- No spaces, no user-supplied raw strings without normalization (IPs are canonicalized, emails/phones are hashed or normalized before use).

| Namespace | Purpose | Owning service |
|---|---|---|
| `rl` | Rate limiting counters | API gateway / rate-limit middleware |
| `session` | Session revocation and auth state | Auth service |
| `lock` | Distributed locks | Payout service, job workers |
| `cb` | Circuit breaker state | Outbound HTTP client wrapper |
| `otp` | One-time passwords and phone verification | Auth / verification service |
| `cache` | Read-through caches | Various (see table) |

Examples:

- `rl:{ip}:{endpoint}` — rate limit counter for an IP on a given endpoint
- `lock:payout:{circleId}` — payout lock for a circle
- `session:revoked:{hash}` — revoked session token hash
- `cb:{serviceName}:{operation}` — circuit breaker state for an outbound dependency

> **Note:** Some legacy keys created before this convention was formalized may not match exactly (e.g. `payout-lock:{circleId}`). Both forms are documented below; new code must use the `lock:payout:{circleId}` form.

---

## Key Reference

### 1. Rate Limiting

Defined in `rate-limit-policies.ts`. Each policy creates counters keyed by client identity and endpoint.

| Key pattern | Value type | TTL | Owning service | Notes |
|---|---|---|---|---|
| `rl:{ip}:{endpoint}` | String (integer counter) | Policy window (see below) | Rate-limit middleware | Incremented with `INCR`; expiry set on first increment. |
| `rl:{ip}:{endpoint}:blocked` | String (`"1"`) | Policy block duration | Rate-limit middleware | Present only when the client is temporarily blocked. |
| `rl:{userId}:{endpoint}` | String (integer counter) | Policy window | Rate-limit middleware | Used for authenticated requests where a user id is available. |
| `rl:{apiKey}:{endpoint}` | String (integer counter) | Policy window | Rate-limit middleware | Used for API-key-authenticated requests. |

**TTL policy:** The TTL equals the policy's window length (e.g. 60s for a per-minute limit, 3600s for an hourly limit). The block key TTL equals the policy's configured block duration. TTLs are always set atomically with the first `INCR` (via `SET ... EX` on `NX` or a Lua script) so counters can never leak without an expiry.

**Value semantics:** The counter value is the number of requests observed in the current window. It is not a timestamp; do not interpret it as one.

---

### 2. Session Revocation

| Key pattern | Value type | TTL | Owning service | Notes |
|---|---|---|---|---|
| `session:revoked:{hash}` | String (`"1"`) | Remaining lifetime of the revoked token (max 30 days) | Auth service | `{hash}` is the SHA-256 of the session/JWT token, never the raw token. Presence means "this token is revoked". |

**TTL policy:** The TTL is set to the token's remaining validity so the key expires naturally once the token would have expired anyway. Revocation entries are never refreshed.

**Why it matters:** Deleting a `session:revoked:*` key **un-revokes** a session. A logged-out or compromised token becomes valid again until its natural expiry. Treat these keys as sensitive.

---

### 3. Distributed Locks

| Key pattern | Value type | TTL | Owning service | Notes |
|---|---|---|---|---|
| `lock:payout:{circleId}` | String (lock owner token / UUID) | 30s (renewed by holder while held) | Payout service | Prevents concurrent payout processing for the same circle. |
| `payout-lock:{circleId}` | String (lock owner token / UUID) | 30s | Payout service | **Legacy** key form. Still read by older workers during rollout; new code writes `lock:payout:{circleId}`. |
| `lock:job:{jobName}:{jobId}` | String (lock owner token / UUID) | Job-specific (default 60s) | Job workers | Ensures a scheduled job runs on a single worker. |

**TTL policy:** Locks always have a TTL so a crashed holder cannot deadlock the system. Holders renew the TTL while the critical section is running. Release is done with a compare-and-delete (Lua script) so a holder cannot delete another holder's lock.

**Why it matters:** Deleting a lock while a payout is in flight allows a second worker to start the same payout, risking double-spend. Never delete `lock:*` or `payout-lock:*` keys manually while the payout service is running.

---

### 4. Circuit Breaker State

| Key pattern | Value type | TTL | Owning service | Notes |
|---|---|---|---|---|
| `cb:{serviceName}:{operation}:state` | String (`closed` \| `open` \| `half_open`) | 300s (sliding) | Outbound HTTP client wrapper | Current breaker state. |
| `cb:{serviceName}:{operation}:failures` | String (integer counter) | 60s | Outbound HTTP client wrapper | Consecutive failure count in the current window. |
| `cb:{serviceName}:{operation}:openedAt` | String (epoch ms) | 300s | Outbound HTTP client wrapper | Timestamp when the breaker last opened; used to compute the cool-down. |

**TTL policy:** All breaker keys expire after the cool-down window so a stale `open` state cannot persist indefinitely if the breaker process dies. State is also reconstructible from scratch (a missing key is treated as `closed`).

**Why it matters:** Deleting `cb:*:state` while a dependency is down forces the breaker to `closed`, sending traffic to a failing dependency and potentially cascading the outage. Deleting them is safe only when you intend to reset the breaker deliberately.

---

### 5. OTP and Phone-Keyed State

| Key pattern | Value type | TTL | Owning service | Notes |
|---|---|---|---|---|
| `otp:{phoneHash}` | String (hashed OTP code) | 300s (5 min) | Verification service | `{phoneHash}` is a normalized, hashed phone number — never the raw number. |
| `otp:{phoneHash}:attempts` | String (integer counter) | 300s | Verification service | Failed verification attempts; used to lock out brute force. |
| `otp:{phoneHash}:cooldown` | String (`"1"`) | 60s | Verification service | Prevents resend spam. |
| `phone:verified:{phoneHash}` | String (user id) | 3600s | Verification service | Short-lived marker that a phone was recently verified. |

**TTL policy:** OTP codes expire after 5 minutes. Attempt counters and cooldowns share the same window so they reset with the code.

**Why it matters:** Deleting `otp:*:attempts` resets brute-force protection for that phone number. Deleting `otp:{phoneHash}` invalidates an in-flight verification (the user must request a new code).

---

### 6. Caches

| Key pattern | Value type | TTL | Owning service | Notes |
|---|---|---|---|---|
| `cache:circle:{circleId}` | String (JSON) | 300s | Circle service | Read-through cache of circle metadata. |
| `cache:user:{userId}:profile` | String (JSON) | 600s | User service | Read-through cache of public profile fields. |
| `cache:feature-flags` | String (JSON) | 60s | Feature flag service | Snapshot of feature flag configuration. |
| `cache:config:{key}` | String (JSON) | 300s | Config service | Cached runtime configuration values. |

**TTL policy:** All caches are read-through with a short TTL and are invalidated on write where practical. A missing key simply causes a cache miss and a database read.

**Why it matters:** Cache keys are the safest to delete — the system will repopulate them. Deleting a large number of cache keys at once can cause a thundering-herd load spike on Postgres, so prefer targeted deletes or let TTLs expire.

---

## Safe to Delete Manually

The following keys can be deleted at any time without correctness impact. The system treats a missing key as a cache miss or a fresh window.

| Key pattern | Effect of deletion |
|---|---|
| `cache:*` | Cache miss; value is reloaded from Postgres. Watch for load spikes if deleting in bulk. |
| `rl:*` | Rate-limit counters reset; clients get a fresh quota. **Only do this deliberately** (e.g. to unblock a legitimate client). |
| `cb:*` | Breaker resets to `closed`. Safe only if the dependency is healthy; otherwise it removes protection. |
| `otp:*:cooldown` | Allows an immediate OTP resend. Minor abuse vector; avoid in production. |

## NOT Safe to Delete Manually

The following keys carry live state. Deleting them while the system is running can cause incidents.

| Key pattern | Risk of deletion |
|---|---|
| `session:revoked:{hash}` | **Un-revokes a logged-out or compromised session.** Security incident. |
| `lock:payout:{circleId}`, `payout-lock:{circleId}` | **Releases an in-flight payout lock**, allowing a concurrent payout for the same circle. Double-spend risk. |
| `lock:job:*` | Allows duplicate execution of a running job. |
| `otp:{phoneHash}` | Invalidates an in-flight verification code; user must restart verification. |
| `otp:{phoneHash}:attempts` | Resets brute-force protection for that phone number. |
| `cb:*:state` (while dependency is down) | Removes circuit breaker protection; can cascade an outage. |
| `phone:verified:{phoneHash}` | Forces re-verification of a recently verified phone. |

> **Rule of thumb:** If the key's namespace is `lock`, `session`, or `otp`, do not delete it manually. If you must clear state (e.g. during an incident), coordinate with the backend lead and prefer targeted `DEL` over `FLUSHDB`/`FLUSHALL`.

---

## Operational Notes

- **Never run `FLUSHALL` or `FLUSHDB` in production.** Use targeted `DEL`/`SCAN`+`UNLINK` and confirm the key namespace first.
- **Inspect before deleting:** use `SCAN 0 MATCH <pattern> COUNT 100` (not `KEYS *`) to list keys, and `TTL <key>` to confirm expiry.
- **TTL invariant:** Every key written by the application must have a TTL. A key with `TTL -1` (no expiry) is a bug — report it.
- **Hashing:** Phone numbers and session tokens are always hashed before being used in keys. Never put raw PII or raw tokens in a Redis key.
- **Memory pressure:** If Redis approaches `maxmemory`, eviction policy should be `volatile-lru` so only keys with a TTL are evicted. Confirm the configured policy before relying on this.

---

## Review Checklist

- [ ] Every key pattern in the codebase is listed above (search for `redis.` / `ioredis` / `setex` / `incr` calls).
- [ ] TTLs match the values configured in code (`rate-limit-policies.ts`, lock TTL constants, etc.).
- [ ] Safe/unsafe classification confirmed by the backend lead.
- [ ] Naming convention adopted for all new code.

**Reviewed by (backend lead):** _pending_