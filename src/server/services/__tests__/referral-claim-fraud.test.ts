/**
 * @jest-environment node
 */
import { grantReferralReward } from "../referral.service";

const mockQ = jest.fn();
jest.mock("@/lib/db", () => ({
  query: jest.fn().mockResolvedValue({ rows: [] }),
  transaction: jest.fn((cb) => cb(mockQ)),
}));
jest.mock("../audit.service", () => ({ logAuditAction: jest.fn().mockResolvedValue({}) }));

import { query } from "@/lib/db";
import { logAuditAction } from "../audit.service";

const referral = {
  id: "ref-1",
  referrer_id: "u-referrer",
  rewarded: false,
  flagged_for_review: false,
};

const user = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  phone: `+234${id}`,
  email: `${id}@x.com`,
  device_fingerprint: `fp-${id}`,
  referral_suspended: false,
  ...overrides,
});

function setup(options: {
  referee?: Record<string, unknown>;
  referrer?: Record<string, unknown>;
  users?: Record<string, unknown>[];
  referral?: Record<string, unknown>;
  strikeRows?: Array<{ referral_strikes: number }>;
} = {}) {
  const {
    referee = user("u-referee"),
    referrer = user("u-referrer"),
    users = [referrer, referee],
    referral: referralRecord = referral,
    strikeRows = [{ referral_strikes: 1 }],
  } = options;

  mockQ.mockReset();
  mockQ
    .mockResolvedValueOnce({ rows: [referralRecord] })
    .mockResolvedValueOnce({ rows: users })
    .mockResolvedValue({ rows: strikeRows });
}

const sqlCalls = () => mockQ.mock.calls.map((call) => String(call[0]));
const fraudLogReason = () =>
  (query as jest.Mock).mock.calls.find((call) =>
    String(call[0]).includes("referral_fraud_audit_log")
  )?.[1]?.[4];

beforeEach(() => jest.clearAllMocks());

describe("grantReferralReward claim-time fraud checks", () => {
  it("does nothing when no referral exists", async () => {
    mockQ.mockResolvedValueOnce({ rows: [] });
    await grantReferralReward("u-referee");
    expect(mockQ).toHaveBeenCalledTimes(1);
    expect(query).not.toHaveBeenCalled();
    expect(logAuditAction).not.toHaveBeenCalled();
  });

  it("does nothing when the referral was already rewarded", async () => {
    setup({ referral: { ...referral, rewarded: true } });
    await grantReferralReward("u-referee");
    expect(mockQ).toHaveBeenCalledTimes(1);
    expect(query).not.toHaveBeenCalled();
  });

  it("does nothing when the referral is already flagged for review", async () => {
    setup({ referral: { ...referral, flagged_for_review: true } });
    await grantReferralReward("u-referee");
    expect(mockQ).toHaveBeenCalledTimes(1);
    expect(query).not.toHaveBeenCalled();
  });

  it("does nothing when the referrer record is missing", async () => {
    setup({ users: [user("u-referee")] });
    await grantReferralReward("u-referee");
    expect(mockQ).toHaveBeenCalledTimes(2);
    expect(query).not.toHaveBeenCalled();
  });

  it("does nothing when the referee record is missing", async () => {
    setup({ users: [user("u-referrer")] });
    await grantReferralReward("u-referee");
    expect(mockQ).toHaveBeenCalledTimes(2);
    expect(query).not.toHaveBeenCalled();
  });

  it("does not reward a suspended referrer", async () => {
    setup({ referrer: user("u-referrer", { referral_suspended: true }) });
    await grantReferralReward("u-referee");
    expect(mockQ).toHaveBeenCalledTimes(2);
    expect(sqlCalls().some((sql) => sql.includes("rewarded = TRUE"))).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects self-referral by matching phone and writes audit logs", async () => {
    setup({ referee: user("u-referee", { phone: "+234u-referrer" }) });
    await grantReferralReward("u-referee");
    expect(sqlCalls().some((sql) => sql.includes("referral_strikes = referral_strikes + 1"))).toBe(true);
    expect(sqlCalls().some((sql) => sql.includes("rewarded = TRUE"))).toBe(false);
    expect(fraudLogReason()).toBe("SELF_REFERRAL");
    expect(logAuditAction).toHaveBeenCalled();
  });

  it("rejects self-referral by case-insensitive email when phones differ", async () => {
    setup({ referee: user("u-referee", { email: "U-REFERRER@X.COM" }) });
    await grantReferralReward("u-referee");
    expect(fraudLogReason()).toBe("SELF_REFERRAL");
    expect(sqlCalls().some((sql) => sql.includes("rewarded = TRUE"))).toBe(false);
  });

  it("suspends the referrer on the third strike", async () => {
    setup({
      referee: user("u-referee", { phone: "+234u-referrer" }),
      strikeRows: [{ referral_strikes: 3 }],
    });
    await grantReferralReward("u-referee");
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining("referral_strikes = referral_strikes + 1"),
      ["u-referrer", 3]
    );
    const details = (logAuditAction as jest.Mock).mock.calls[0][4].details;
    expect(details.strikes).toBe(3);
    expect(details.suspended).toBe(true);
  });

  it("does not suspend the referrer before the third strike", async () => {
    setup({
      referee: user("u-referee", { phone: "+234u-referrer" }),
      strikeRows: [{ referral_strikes: 2 }],
    });
    await grantReferralReward("u-referee");
    const details = (logAuditAction as jest.Mock).mock.calls[0][4].details;
    expect(details.strikes).toBe(2);
    expect(details.suspended).toBe(false);
  });

  it("defaults to zero strikes when the strike update returns no row", async () => {
    setup({
      referee: user("u-referee", { phone: "+234u-referrer" }),
      strikeRows: [],
    });
    await grantReferralReward("u-referee");
    const details = (logAuditAction as jest.Mock).mock.calls[0][4].details;
    expect(details.strikes).toBe(0);
    expect(details.suspended).toBe(false);
  });

  it("flags same-device referrals for manual review without rewarding", async () => {
    setup({ referee: user("u-referee", { device_fingerprint: "fp-u-referrer" }) });
    await grantReferralReward("u-referee");
    expect(sqlCalls().some((sql) => sql.includes("flagged_for_review = TRUE"))).toBe(true);
    expect(sqlCalls().some((sql) => sql.includes("rewarded = TRUE"))).toBe(false);
    expect(fraudLogReason()).toBe("SAME_DEVICE");
    expect((logAuditAction as jest.Mock).mock.calls[0][4].details.manualReview).toBe(true);
  });

  it("processes a legitimate referral and awards reputation", async () => {
    setup();
    await grantReferralReward("u-referee");
    expect(sqlCalls().some((sql) => sql.includes("rewarded = TRUE"))).toBe(true);
    expect(sqlCalls().some((sql) => sql.includes("reputation_score = LEAST"))).toBe(true);
    expect(fraudLogReason()).toBeUndefined();
    expect(logAuditAction).not.toHaveBeenCalled();
  });

  it("treats missing phone, email and device values as non-matches", async () => {
    setup({
      referrer: user("u-referrer", { phone: null, email: null, device_fingerprint: null }),
      referee: user("u-referee", { phone: null, email: null, device_fingerprint: null }),
    });
    await grantReferralReward("u-referee");
    expect(sqlCalls().some((sql) => sql.includes("rewarded = TRUE"))).toBe(true);
    expect(fraudLogReason()).toBeUndefined();
  });
  it("treats null referee identifiers as non-matches when referrer identifiers exist", async () => {
    setup({
      referee: user("u-referee", { phone: null, email: null, device_fingerprint: null }),
    });
    await grantReferralReward("u-referee");
    expect(sqlCalls().some((sql) => sql.includes("rewarded = TRUE"))).toBe(true);
    expect(fraudLogReason()).toBeUndefined();
  });

});
