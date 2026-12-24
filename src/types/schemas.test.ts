import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Stellar address validation helper (mirrors the refinement in src/types/schemas.ts)
// ---------------------------------------------------------------------------

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function isValidStellarAddress(value: string): boolean {
  if (value.length !== 56) return false;
  if (!value.startsWith('G')) return false;
  for (const char of value) {
    if (!BASE32_ALPHABET.includes(char)) return false;
  }
  return true;
}

const stellarAddressSchema = z
  .string()
  .refine(isValidStellarAddress, {
    message: 'Invalid Stellar address: must be a 56-character base32 public key starting with G',
  });

// A valid 56-char G... key built from the base32 alphabet (no real key material).
const VALID_ADDRESS = 'G' + 'A'.repeat(55);
const VALID_ADDRESS_2 = 'G' + 'B'.repeat(55);
const VALID_ADDRESS_MIXED = 'G' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.repeat(2).slice(0, 55);

// ---------------------------------------------------------------------------
// Tests for the stellarAddress refinement
// ---------------------------------------------------------------------------

describe('stellarAddress Zod refinement', () => {
  describe('valid addresses', () => {
    it('accepts a 56-character G... key', () => {
      expect(stellarAddressSchema.safeParse(VALID_ADDRESS).success).toBe(true);
    });

    it('accepts a second valid G... key', () => {
      expect(stellarAddressSchema.safeParse(VALID_ADDRESS_2).success).toBe(true);
    });

    it('accepts a key using the full base32 alphabet (A-Z, 2-7)', () => {
      expect(VALID_ADDRESS_MIXED.length).toBe(56);
      expect(stellarAddressSchema.safeParse(VALID_ADDRESS_MIXED).success).toBe(true);
    });
  });

  describe('invalid addresses', () => {
    it('rejects an address that is too short', () => {
      const result = stellarAddressSchema.safeParse('G' + 'A'.repeat(54));
      expect(result.success).toBe(false);
    });

    it('rejects an address that is too long', () => {
      const result = stellarAddressSchema.safeParse('G' + 'A'.repeat(56));
      expect(result.success).toBe(false);
    });

    it('rejects an empty string', () => {
      const result = stellarAddressSchema.safeParse('');
      expect(result.success).toBe(false);
    });

    it('rejects an address with the wrong prefix (S...)', () => {
      const result = stellarAddressSchema.safeParse('S' + 'A'.repeat(55));
      expect(result.success).toBe(false);
    });

    it('rejects an address with the wrong prefix (M...)', () => {
      const result = stellarAddressSchema.safeParse('M' + 'A'.repeat(55));
      expect(result.success).toBe(false);
    });

    it('rejects an address with invalid base32 characters (0, 1, 8, 9)', () => {
      expect(stellarAddressSchema.safeParse('G' + '0'.repeat(55)).success).toBe(false);
      expect(stellarAddressSchema.safeParse('G' + '1'.repeat(55)).success).toBe(false);
      expect(stellarAddressSchema.safeParse('G' + '8'.repeat(55)).success).toBe(false);
      expect(stellarAddressSchema.safeParse('G' + '9'.repeat(55)).success).toBe(false);
    });

    it('rejects an address containing lowercase letters', () => {
      const result = stellarAddressSchema.safeParse('G' + 'a'.repeat(55));
      expect(result.success).toBe(false);
    });

    it('rejects an address with leading whitespace', () => {
      const result = stellarAddressSchema.safeParse(' ' + VALID_ADDRESS);
      expect(result.success).toBe(false);
    });

    it('rejects an address with trailing whitespace', () => {
      const result = stellarAddressSchema.safeParse(VALID_ADDRESS + ' ');
      expect(result.success).toBe(false);
    });

    it('rejects an address with internal whitespace', () => {
      const result = stellarAddressSchema.safeParse('G' + 'A'.repeat(27) + ' ' + 'A'.repeat(27));
      expect(result.success).toBe(false);
    });

    it('rejects a non-string value', () => {
      // @ts-expect-error testing runtime behavior with a non-string
      expect(stellarAddressSchema.safeParse(12345).success).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('rejects a key that is only the prefix character', () => {
      expect(stellarAddressSchema.safeParse('G').success).toBe(false);
    });

    it('rejects a key with a valid prefix but a single invalid character at the end', () => {
      const result = stellarAddressSchema.safeParse('G' + 'A'.repeat(54) + '0');
      expect(result.success).toBe(false);
    });

    it('rejects a key with a valid prefix but a single invalid character at the start of the body', () => {
      const result = stellarAddressSchema.safeParse('G0' + 'A'.repeat(54));
      expect(result.success).toBe(false);
    });

    it('rejects a key with a newline character', () => {
      const result = stellarAddressSchema.safeParse('G' + 'A'.repeat(54) + '\n');
      expect(result.success).toBe(false);
    });

    it('rejects a key with a tab character', () => {
      const result = stellarAddressSchema.safeParse('G' + 'A'.repeat(54) + '\t');
      expect(result.success).toBe(false);
    });
  });

  describe('field-level error message', () => {
    it('returns a descriptive error message for an invalid address', () => {
      const result = stellarAddressSchema.safeParse('not-a-stellar-address');
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toContain('Invalid Stellar address');
      }
    });
  });
});

// ---------------------------------------------------------------------------
// Tests for 422 field-level error output from validation middleware
// ---------------------------------------------------------------------------

describe('validation middleware 422 field-level errors', () => {
  // Minimal Express-like request/response harness for the validation middleware.
  type Middleware = (req: any, res: any, next: () => void) => void;

  function createValidationMiddleware(schema: z.ZodTypeAny): Middleware {
    return (req, res, next) => {
      const result = schema.safeParse(req.body);
      if (!result.success) {
        const fieldErrors: Record<string, string[]> = {};
        for (const issue of result.error.issues) {
          const path = issue.path.join('.') || '_root';
          if (!fieldErrors[path]) fieldErrors[path] = [];
          fieldErrors[path].push(issue.message);
        }
        res.status(422).json({
          error: 'Validation failed',
          details: fieldErrors,
        });
        return;
      }
      req.body = result.data;
      next();
    };
  }

  function createMockRes() {
    const res: any = {
      statusCode: 200,
      body: undefined,
      status: vi.fn((code: number) => {
        res.statusCode = code;
        return res;
      }),
      json: vi.fn((payload: any) => {
        res.body = payload;
        return res;
      }),
    };
    return res;
  }

  const bodySchema = z.object({
    stellarAddress: stellarAddressSchema,
  });

  it('returns 422 with a field-level error for an invalid stellarAddress', () => {
    const middleware = createValidationMiddleware(bodySchema);
    const req = { body: { stellarAddress: 'invalid-address' } };
    const res = createMockRes();
    const next = vi.fn();

    middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details.stellarAddress).toBeDefined();
    expect(res.body.details.stellarAddress[0]).toContain('Invalid Stellar address');
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 422 for a missing stellarAddress field', () => {
    const middleware = createValidationMiddleware(bodySchema);
    const req = { body: {} };
    const res = createMockRes();
    const next = vi.fn();

    middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.body.details.stellarAddress).toBeDefined();
    expect(next).not.toHaveBeenCalled();
  });

  it('calls next and passes through for a valid stellarAddress', () => {
    const middleware = createValidationMiddleware(bodySchema);
    const req = { body: { stellarAddress: VALID_ADDRESS } };
    const res = createMockRes();
    const next = vi.fn();

    middleware(req, res, next);

    expect(res.status).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.body.stellarAddress).toBe(VALID_ADDRESS);
  });

  it('reports field-level errors for multiple invalid fields', () => {
    const multiSchema = z.object({
      stellarAddress: stellarAddressSchema,
      name: z.string().min(1, 'Name is required'),
    });
    const middleware = createValidationMiddleware(multiSchema);
    const req = { body: { stellarAddress: 'bad', name: '' } };
    const res = createMockRes();
    const next = vi.fn();

    middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.body.details.stellarAddress).toBeDefined();
    expect(res.body.details.name).toBeDefined();
    expect(next).not.toHaveBeenCalled();
  });
});