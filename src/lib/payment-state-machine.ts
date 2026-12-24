import {
  CONTRIBUTION_STATUSES,
  PAYOUT_STATUSES,
  InvalidStateTransitionError,
  canTransitionContribution,
  assertContributionTransition,
  isTerminalContributionState,
  canTransitionPayout,
  assertPayoutTransition,
  isTerminalPayoutState,
  type ContributionState,
  type PayoutState,
} from "../payment-state-machine";

// ─── Expected transition tables (mirrors the module's documented rules) ─────

const EXPECTED_CONTRIBUTION_TRANSITIONS: Record<ContributionState, ContributionState[]> = {
  pending: ["confirmed", "failed", "missed"],
  confirmed: ["refund_pending"],
  failed: [],
  missed: [],
  refund_pending: ["refunded"],
  refunded: [],
};

const EXPECTED_PAYOUT_TRANSITIONS: Record<PayoutState, PayoutState[]> = {
  pending: ["completed", "failed"],
  completed: [],
  failed: ["pending"],
};

// ─── Contributions ──────────────────────────────────────────────────────────

describe("payment-state-machine: contributions", () => {
  it("exposes the full set of contribution statuses", () => {
    expect(CONTRIBUTION_STATUSES).toEqual([
      "pending",
      "confirmed",
      "missed",
      "failed",
      "refund_pending",
      "refunded",
    ]);
  });

  // Table-driven: enumerate every (from, to) pair across all statuses.
  const contributionPairs: Array<[ContributionState, ContributionState]> = [];
  for (const from of CONTRIBUTION_STATUSES) {
    for (const to of CONTRIBUTION_STATUSES) {
      contributionPairs.push([from, to]);
    }
  }

  it.each(contributionPairs)(
    "canTransitionContribution(%s -> %s) matches the documented table",
    (from, to) => {
      const expected =
        from !== to && EXPECTED_CONTRIBUTION_TRANSITIONS[from].includes(to);
      expect(canTransitionContribution(from, to)).toBe(expected);
    }
  );

  it.each(contributionPairs)(
    "assertContributionTransition(%s -> %s) throws iff the transition is disallowed",
    (from, to) => {
      const allowed =
        from !== to && EXPECTED_CONTRIBUTION_TRANSITIONS[from].includes(to);

      if (allowed) {
        expect(() => assertContributionTransition(from, to)).not.toThrow();
      } else {
        expect(() => assertContributionTransition(from, to)).toThrow(
          InvalidStateTransitionError
        );
        expect(() => assertContributionTransition(from, to)).toThrow(
          `Invalid contribution status transition: ${from} -> ${to}`
        );
      }
    }
  );

  it("rejects no-op transitions even when the state is otherwise non-terminal", () => {
    expect(canTransitionContribution("pending", "pending")).toBe(false);
    expect(canTransitionContribution("confirmed", "confirmed")).toBe(false);
    expect(canTransitionContribution("refund_pending", "refund_pending")).toBe(false);
  });

  it("rejects transitions out of terminal states", () => {
    for (const terminal of ["failed", "missed", "refunded"] as ContributionState[]) {
      for (const to of CONTRIBUTION_STATUSES) {
        expect(canTransitionContribution(terminal, to)).toBe(false);
      }
    }
  });

  it.each([
    ["pending", false],
    ["confirmed", false],
    ["refund_pending", false],
    ["failed", true],
    ["missed", true],
    ["refunded", true],
  ] as Array<[ContributionState, boolean]>)(
    "isTerminalContributionState(%s) === %s",
    (state, expected) => {
      expect(isTerminalContributionState(state)).toBe(expected);
    }
  );

  it("InvalidStateTransitionError carries entity/from/to and a descriptive message", () => {
    const err = new InvalidStateTransitionError("contribution", "refunded", "pending");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(InvalidStateTransitionError);
    expect(err.name).toBe("InvalidStateTransitionError");
    expect(err.entity).toBe("contribution");
    expect(err.from).toBe("refunded");
    expect(err.to).toBe("pending");
    expect(err.message).toBe("Invalid contribution status transition: refunded -> pending");
  });
});

// ─── Payouts ────────────────────────────────────────────────────────────────

describe("payment-state-machine: payouts", () => {
  it("exposes the full set of payout statuses", () => {
    expect(PAYOUT_STATUSES).toEqual(["pending", "completed", "failed"]);
  });

  const payoutPairs: Array<[PayoutState, PayoutState]> = [];
  for (const from of PAYOUT_STATUSES) {
    for (const to of PAYOUT_STATUSES) {
      payoutPairs.push([from, to]);
    }
  }

  it.each(payoutPairs)(
    "canTransitionPayout(%s -> %s) matches the documented table",
    (from, to) => {
      const expected = from !== to && EXPECTED_PAYOUT_TRANSITIONS[from].includes(to);
      expect(canTransitionPayout(from, to)).toBe(expected);
    }
  );

  it.each(payoutPairs)(
    "assertPayoutTransition(%s -> %s) throws iff the transition is disallowed",
    (from, to) => {
      const allowed = from !== to && EXPECTED_PAYOUT_TRANSITIONS[from].includes(to);

      if (allowed) {
        expect(() => assertPayoutTransition(from, to)).not.toThrow();
      } else {
        expect(() => assertPayoutTransition(from, to)).toThrow(
          InvalidStateTransitionError
        );
        expect(() => assertPayoutTransition(from, to)).toThrow(
          `Invalid payout status transition: ${from} -> ${to}`
        );
      }
    }
  );

  it("rejects no-op transitions", () => {
    expect(canTransitionPayout("pending", "pending")).toBe(false);
    expect(canTransitionPayout("completed", "completed")).toBe(false);
    expect(canTransitionPayout("failed", "failed")).toBe(false);
  });

  it("allows retrying a failed payout back to pending", () => {
    expect(canTransitionPayout("failed", "pending")).toBe(true);
    expect(() => assertPayoutTransition("failed", "pending")).not.toThrow();
  });

  it("rejects transitions out of completed", () => {
    for (const to of PAYOUT_STATUSES) {
      expect(canTransitionPayout("completed", to)).toBe(false);
    }
  });

  it.each([
    ["pending", false],
    ["completed", true],
    ["failed", false],
  ] as Array<[PayoutState, boolean]>)(
    "isTerminalPayoutState(%s) === %s",
    (state, expected) => {
      expect(isTerminalPayoutState(state)).toBe(expected);
    }
  );

  it("InvalidStateTransitionError for payouts carries the payout entity", () => {
    const err = new InvalidStateTransitionError("payout", "completed", "pending");
    expect(err.entity).toBe("payout");
    expect(err.message).toBe("Invalid payout status transition: completed -> pending");
  });
});