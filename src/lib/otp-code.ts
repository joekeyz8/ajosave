/**
 * OTP code helpers (#109): cryptographically secure generation and constant-time comparison.
 * Kept free of Redis/config imports so it is cheap to load anywhere.
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";

export const OTP_LENGTH = 6;

/** A uniformly random OTP of {@link OTP_LENGTH} digits (never a leading zero). */
export function generateOtp(): string {
  return randomInt(10 ** (OTP_LENGTH - 1), 10 ** OTP_LENGTH).toString();
}

/**
 * Compare a submitted OTP with the stored one without leaking, through timing, how many
 * leading digits matched. A missing stored code never matches.
 */
export function otpMatches(stored: string | null | undefined, submitted: string): boolean {
  if (!stored) return false;
  const a = Buffer.from(stored, "utf8");
  const b = Buffer.from(submitted, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/* -------------------------------------------------------------------------- */
/* TOTP helpers (#612)                                                        */
/* -------------------------------------------------------------------------- */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
/** Number of adjacent time steps accepted on either side of the current one. */
export const TOTP_WINDOW = 1;

export const RECOVERY_CODE_COUNT = 10;
export const RECOVERY_CODE_LENGTH = 10;

/** Encode raw bytes as RFC 4648 base32 (no padding), as used by authenticator apps. */
export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/** Decode an RFC 4648 base32 string (padding and whitespace tolerated). */
export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Generate a random base32 TOTP secret (160 bits, per RFC 4226 recommendation). */
export function generateTotpSecret(byteLength = 20): string {
  return base32Encode(randomBytes(byteLength));
}

/** Build an otpauth:// URI suitable for QR-code rendering in authenticator apps. */
export function buildTotpUri(options: {
  secret: string;
  accountName: string;
  issuer?: string;
}): string {
  const issuer = options.issuer ?? "Circles";
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(options.accountName)}`;
  const params = new URLSearchParams({
    secret: options.secret.replace(/\s+/g, "").toUpperCase(),
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** Compute the HOTP value for a given counter (RFC 4226). */
function hotp(secret: Buffer, counter: number, digits: number): string {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac("sha1", secret).update(buf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return (binary % 10 ** digits).toString().padStart(digits, "0");
}

/** Compute the TOTP code for a specific time step. */
export function totpAt(secret: string, timeStep: number, digits = TOTP_DIGITS): string {
  return hotp(base32Decode(secret), timeStep, digits);
}

/**
 * Verify a submitted TOTP code against a secret, allowing a small window of adjacent
 * time steps for clock drift. Comparison is constant-time.
 */
export function verifyTotp(
  secret: string | null | undefined,
  submitted: string,
  options: { now?: number; window?: number; digits?: number } = {},
): boolean {
  if (!secret) return false;
  const code = submitted.replace(/\s+/g, "");
  const digits = options.digits ?? TOTP_DIGITS;
  if (code.length !== digits || !/^\d+$/.test(code)) return false;

  const now = options.now ?? Date.now();
  const window = options.window ?? TOTP_WINDOW;
  const currentStep = Math.floor(now / 1000 / TOTP_PERIOD_SECONDS);

  let matched = false;
  for (let offset = -window; offset <= window; offset++) {
    const expected = totpAt(secret, currentStep + offset, digits);
    if (otpMatches(expected, code)) matched = true;
  }
  return matched;
}

/** Generate a single one-time recovery code (uppercase alphanumeric, grouped). */
export function generateRecoveryCode(length = RECOVERY_CODE_LENGTH): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let raw = "";
  for (let i = 0; i < length; i++) {
    raw += alphabet[randomInt(alphabet.length)];
  }
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

/** Generate a fresh batch of one-time recovery codes. */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    codes.add(generateRecoveryCode());
  }
  return [...codes];
}

/** Normalize a recovery code for storage/comparison (strip separators, uppercase). */
export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

/**
 * Verify a submitted recovery code against a list of stored codes, returning the
 * matching stored code (so the caller can remove it) or null. Constant-time per entry.
 */
export function verifyRecoveryCode(
  storedCodes: readonly string[] | null | undefined,
  submitted: string,
): string | null {
  if (!storedCodes || storedCodes.length === 0) return null;
  const normalized = normalizeRecoveryCode(submitted);
  if (!normalized) return null;
  let match: string | null = null;
  for (const stored of storedCodes) {
    if (otpMatches(normalizeRecoveryCode(stored), normalized)) {
      match = stored;
    }
  }
  return match;
}