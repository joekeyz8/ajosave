/**
 * PII Encryption Utilities — Issue #138
 *
 * Provides AES-256-GCM authenticated encryption for PII fields (phone, email)
 * and HMAC-SHA256 blind-index helpers so encrypted values remain searchable.
 *
 * Environment variables required:
 *   PII_ENCRYPTION_KEY  — 64 hex chars (32 bytes), used for AES-256-GCM
 *   PII_HMAC_KEY        — 64 hex chars (32 bytes), used for HMAC-SHA256 indexes
 *
 * Generate both with:
 *   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // 96-bit IV recommended for GCM
const TAG_BYTES = 16;
const ENCODING = "base64url" as const;

/**
 * Thrown when AES-256-GCM tag verification fails (key mismatch or tampered ciphertext).
 * Callers should NOT swallow this — surface a 500 response and alert operations.
 */
export class PiiDecryptionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PiiDecryptionError";
  }
}

function getEncryptionKey(): Buffer {
  const hex = process.env.PII_ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error("PII_ENCRYPTION_KEY must be a 64-char hex string (32 bytes)");
  }
  return Buffer.from(hex, "hex");
}

function getHmacKey(): Buffer {
  const hex = process.env.PII_HMAC_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error("PII_HMAC_KEY must be a 64-char hex string (32 bytes)");
  }
  return Buffer.from(hex, "hex");
}

/**
 * Encrypt a plaintext string with AES-256-GCM.
 * Returns a compact "<iv>.<ciphertext>.<tag>" base64url string.
 */
export function encrypt(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, ciphertext, tag].map((b) => b.toString(ENCODING)).join(".");
}

/**
 * Decrypt a value produced by `encrypt()`.
 * Throws if the authentication tag is invalid (tamper detection).
 * Never returns null silently — callers must handle the thrown error and surface a 500.
 */
export function decrypt(encrypted: string): string {
  const key = getEncryptionKey();
  const parts = encrypted.split(".");
  if (parts.length !== 3) throw new Error("Invalid encrypted payload format");
  const [ivB64, ciphertextB64, tagB64] = parts;
  const iv = Buffer.from(ivB64, ENCODING);
  const ciphertext = Buffer.from(ciphertextB64, ENCODING);
  const tag = Buffer.from(tagB64, ENCODING);
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch (cause) {
    // Surface to Sentry / alerting pipelines via a named error class
    const err = new PiiDecryptionError(
      `AES-256-GCM authentication tag verification failed — possible key mismatch or data tampering`,
      { cause }
    );
    // Best-effort: emit to stderr so log aggregation picks it up without leaking ciphertext
    console.error("[encryption] ALERT: decryption failure", { error: err.message });
    throw err;
  }
}

/**
 * Compute a deterministic HMAC-SHA256 blind index for a plaintext value.
 * Use this in WHERE clauses instead of the raw plaintext.
 * Returns a 44-char base64url string.
 */
export function hmacIndex(value: string): string {
  return createHmac("sha256", getHmacKey()).update(value, "utf8").digest(ENCODING);
}

/**
 * Constant-time comparison of two HMAC indexes to prevent timing attacks.
 */
export function hmacIndexEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

if (process.env.NODE_ENV === "test") {
  // Jest specs for src/lib/encryption.ts (Issue #521)
  describe("encryption", () => {
    const ENCRYPTION_KEY = "a".repeat(64);
    const HMAC_KEY = "b".repeat(64);
    const OTHER_ENCRYPTION_KEY = "c".repeat(64);
    const originalEnv = { ...process.env };

    beforeEach(() => {
      process.env.PII_ENCRYPTION_KEY = ENCRYPTION_KEY;
      process.env.PII_HMAC_KEY = HMAC_KEY;
    });

    afterEach(() => {
      process.env = { ...originalEnv };
      jest.restoreAllMocks();
    });

    describe("encrypt / decrypt roundtrip", () => {
      it("roundtrips a plaintext string", () => {
        const plaintext = "user@example.com";
        const encrypted = encrypt(plaintext);
        expect(encrypted).not.toContain(plaintext);
        expect(encrypted.split(".")).toHaveLength(3);
        expect(decrypt(encrypted)).toBe(plaintext);
      });

      it("roundtrips an empty string", () => {
        expect(decrypt(encrypt(""))).toBe("");
      });

      it("roundtrips unicode and long values", () => {
        const plaintext = "📞 +1-555-0100 — " + "x".repeat(1000);
        expect(decrypt(encrypt(plaintext))).toBe(plaintext);
      });

      it("produces different ciphertexts for the same plaintext (random IV)", () => {
        const a = encrypt("+15550100");
        const b = encrypt("+15550100");
        expect(a).not.toBe(b);
        expect(decrypt(a)).toBe("+15550100");
        expect(decrypt(b)).toBe("+15550100");
      });

      it("rejects malformed payloads", () => {
        expect(() => decrypt("not-a-valid-payload")).toThrow(
          "Invalid encrypted payload format"
        );
        expect(() => decrypt("a.b")).toThrow("Invalid encrypted payload format");
      });

      it("throws when PII_ENCRYPTION_KEY is missing or malformed", () => {
        delete process.env.PII_ENCRYPTION_KEY;
        expect(() => encrypt("x")).toThrow(/PII_ENCRYPTION_KEY/);
        process.env.PII_ENCRYPTION_KEY = "short";
        expect(() => encrypt("x")).toThrow(/PII_ENCRYPTION_KEY/);
      });
    });

    describe("tamper detection", () => {
      it("rejects a tampered ciphertext", () => {
        const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
        const [iv, ciphertext, tag] = encrypt("secret@example.com").split(".");
        const tampered = Buffer.from(ciphertext, "base64url");
        tampered[0] ^= 0xff;
        const payload = [iv, tampered.toString("base64url"), tag].join(".");

        expect(() => decrypt(payload)).toThrow(PiiDecryptionError);
        expect(errorSpy).toHaveBeenCalled();
      });

      it("rejects a tampered auth tag", () => {
        jest.spyOn(console, "error").mockImplementation(() => {});
        const [iv, ciphertext, tag] = encrypt("secret@example.com").split(".");
        const tamperedTag = Buffer.from(tag, "base64url");
        tamperedTag[0] ^= 0xff;
        const payload = [iv, ciphertext, tamperedTag.toString("base64url")].join(".");

        expect(() => decrypt(payload)).toThrow(PiiDecryptionError);
      });
    });

    describe("key mismatch", () => {
      it("throws PiiDecryptionError when decrypting with a different key", () => {
        jest.spyOn(console, "error").mockImplementation(() => {});
        const encrypted = encrypt("secret@example.com");
        process.env.PII_ENCRYPTION_KEY = OTHER_ENCRYPTION_KEY;

        expect(() => decrypt(encrypted)).toThrow(PiiDecryptionError);
      });
    });

    describe("hmacIndex / hmacIndexEquals", () => {
      it("is deterministic for the same value and key", () => {
        expect(hmacIndex("user@example.com")).toBe(hmacIndex("user@example.com"));
      });

      it("differs for different values", () => {
        expect(hmacIndex("a@example.com")).not.toBe(hmacIndex("b@example.com"));
      });

      it("throws when PII_HMAC_KEY is missing or malformed", () => {
        delete process.env.PII_HMAC_KEY;
        expect(() => hmacIndex("x")).toThrow(/PII_HMAC_KEY/);
        process.env.PII_HMAC_KEY = "short";
        expect(() => hmacIndex("x")).toThrow(/PII_HMAC_KEY/);
      });

      it("compares indexes in constant time", () => {
        const index = hmacIndex("user@example.com");
        expect(hmacIndexEquals(index, index)).toBe(true);
        expect(hmacIndexEquals(index, hmacIndex("other@example.com"))).toBe(false);
        expect(hmacIndexEquals(index, "short")).toBe(false);
      });
    });
  });
}
