import { z } from "zod";

/**
 * Stellar StrKey (G... public key) validation.
 *
 * A valid Stellar public key is a 56-character base32 string that starts with
 * "G" and decodes to a 35-byte payload: 1 version byte (0x30 for ed25519 public
 * keys), 32 key bytes, and a 2-byte CRC16-XModem checksum.
 */
const STELLAR_BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STELLAR_PUBLIC_KEY_VERSION = 0x30;

function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0x0000;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function base32Decode(input: string): Uint8Array | null {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of input) {
    const idx = STELLAR_BASE32_ALPHABET.indexOf(char);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

export function isValidStellarAddress(address: string): boolean {
  if (typeof address !== "string" || address.length !== 56) return false;
  if (!address.startsWith("G")) return false;
  if (!/^[A-Z2-7]+$/.test(address)) return false;

  const decoded = base32Decode(address);
  if (!decoded || decoded.length !== 35) return false;
  if (decoded[0] !== STELLAR_PUBLIC_KEY_VERSION) return false;

  const payload = decoded.subarray(0, 33);
  const checksum = decoded[33] | (decoded[34] << 8);
  return crc16Xmodem(payload) === checksum;
}

export const stellarAddressSchema = z
  .string({ invalid_type_error: "Stellar address must be a string" })
  .refine(isValidStellarAddress, {
    message: "Invalid Stellar address: must be a 56-character G... public key",
  });

/**
 * Bounds mirror the DB CHECK constraints added in migration
 * 1791300000000_circle-size-contribution-constraints.ts (issue #226 / #426).
 *
 * maxMembers:          2 – 50   (DB: circles_max_members_min / _max)
 * contributionAmount:  500 – 1,000,000 NGN  (DB: contribution_ngn_min / _max)
 *
 * Validating here before the DB call means clients receive a structured 422
 * with field-level messages instead of a raw PostgreSQL constraint error.
 */
export const createCircleSchema = z.object({
  name: z.string().min(3, "Circle name must be at least 3 characters").max(60),
  contributionAmount: z
    .number()
    .int("Contribution amount must be a whole number")
    .min(500, "Minimum contribution is 500 NGN")
    .max(1_000_000, "Maximum contribution is 1,000,000 NGN"),
  contributionCurrency: z.enum(["NGN", "GBP", "USD", "EUR"], {
    errorMap: () => ({ message: "Currency must be NGN, GBP, USD, or EUR" }),
  }),
  maxMembers: z.number().int().min(2, "Minimum 2 members").max(50, "Maximum 50 members"),
  cycleFrequency: z.enum(["weekly", "biweekly", "monthly"]),
  circleType: z.enum(["public", "private"]).default("public"),
  gracePeriodHours: z.number().int().min(0).max(168).default(24),
  payoutMethod: z.enum(["fixed", "randomized"]).default("fixed"),
  yieldStrategy: z.enum(["none", "blend"]).default("none"),
  penaltyPercent: z.number().int().min(0).max(100).default(10),
  templateId: z.string().max(60).optional(),
  stellarAddress: stellarAddressSchema.optional(),
});

export const joinCircleSchema = z.object({
  circleId: z.string().uuid(),
  stellarPublicKey: stellarAddressSchema,
  token: z.string().optional(),
});

export const updateProfileSchema = z.object({
  displayName: z.string().min(1, "Display name is required").max(80).optional(),
  email: z.string().email("Invalid email address").optional(),
  stellarAddress: stellarAddressSchema.optional(),
});

export const verifyOtpSchema = z.object({
  phone: z.string().regex(/^\+?[1-9]\d{9,14}$/),
  otp: z.string().length(6),
});

export const sendOtpSchema = z.object({
  phone: z.string().regex(/^\+?[1-9]\d{9,14}$/, "Invalid phone number"),
});

export const smsPreferencesSchema = z.object({
  enabled: z.boolean({ invalid_type_error: "enabled must be a boolean" }),
});

export const themePreferenceSchema = z.enum(["light", "dark", "system"], {
  errorMap: () => ({ message: "Theme preference must be light, dark, or system" }),
});

export type CreateCircleInput = z.infer<typeof createCircleSchema>;
export type JoinCircleInput = z.infer<typeof joinCircleSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
export type SendOtpInput = z.infer<typeof sendOtpSchema>;
export type SmsPreferencesInput = z.infer<typeof smsPreferencesSchema>;
export type ThemePreference = z.infer<typeof themePreferenceSchema>;
