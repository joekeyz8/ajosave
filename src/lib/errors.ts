/**
 * Centralized application error classes and factory helpers.
 *
 * Usage:
 *   throw notFound("Circle not found");
 *   throw validationError("Amount must be positive", { field: "amount" });
 *
 * In middleware, catch AppError instances to return structured API responses.
 */

import { ErrorCode } from "../types/errors";

// ─── AppError ─────────────────────────────────────────────────────────────────

export class AppError extends Error {
  /** Machine-readable error code, e.g. ErrorCode.NOT_FOUND */
  readonly code: ErrorCode;
  /** HTTP status code */
  readonly statusCode: number;
  /** Optional structured details (field errors, context, etc.) */
  readonly details?: unknown;

  constructor(
    message: string,
    code: ErrorCode,
    statusCode: number,
    details?: unknown
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;

    // Maintain proper prototype chain in transpiled code
    Object.setPrototypeOf(this, new.target.prototype);
  }

  /** Serialize to a plain object suitable for JSON API responses. */
  toJSON(): { success: false; error: string; code: ErrorCode; details?: unknown } {
    const base: { success: false; error: string; code: ErrorCode; details?: unknown } = {
      success: false,
      error: this.message,
      code: this.code,
    };
    if (this.details !== undefined) {
      base.details = this.details;
    }
    return base;
  }
}

// ─── Factory helpers ──────────────────────────────────────────────────────────

/**
 * 400 Bad Request — the request was malformed or missing required fields.
 */
export function badRequest(message = "Bad request", details?: unknown): AppError {
  return new AppError(message, ErrorCode.BAD_REQUEST, 400, details);
}

/**
 * 401 Unauthorized — the request lacks valid authentication credentials.
 */
export function unauthorized(message = "Unauthorized", details?: unknown): AppError {
  return new AppError(message, ErrorCode.UNAUTHORIZED, 401, details);
}

/**
 * 403 Forbidden — the authenticated user does not have permission.
 */
export function forbidden(message = "Forbidden", details?: unknown): AppError {
  return new AppError(message, ErrorCode.FORBIDDEN, 403, details);
}

/**
 * 404 Not Found — the requested resource does not exist.
 */
export function notFound(message = "Not found", details?: unknown): AppError {
  return new AppError(message, ErrorCode.NOT_FOUND, 404, details);
}

/**
 * 409 Conflict — the request conflicts with existing state (duplicate, already exists, etc.).
 */
export function conflict(message = "Conflict", details?: unknown): AppError {
  return new AppError(message, ErrorCode.CONFLICT, 409, details);
}

/**
 * 422 Unprocessable Entity — input validation failed with field-level details.
 */
export function validationError(message = "Validation error", details?: unknown): AppError {
  return new AppError(message, ErrorCode.VALIDATION_ERROR, 422, details);
}

/**
 * 429 Too Many Requests — rate limit exceeded.
 */
export function tooManyRequests(message = "Too many requests", details?: unknown): AppError {
  return new AppError(message, ErrorCode.RATE_LIMITED, 429, details);
}

/**
 * 500 Internal Server Error — an unexpected server-side error occurred.
 */
export function internalError(message = "Internal server error", details?: unknown): AppError {
  return new AppError(message, ErrorCode.INTERNAL_ERROR, 500, details);
}

/**
 * 503 Service Unavailable — a dependency (e.g. the database) timed out or is unavailable.
 */
export function serviceUnavailable(message = "Service temporarily unavailable", details?: unknown): AppError {
  return new AppError(message, ErrorCode.SERVICE_UNAVAILABLE, 503, details);
}

// ─── Domain-specific helpers ──────────────────────────────────────────────────

/**
 * 404 Not Found — the requested circle does not exist.
 */
export function circleNotFound(message = "Circle not found", details?: unknown): AppError {
  return new AppError(message, ErrorCode.CIRCLE_NOT_FOUND, 404, details);
}

/**
 * 403/422 — the user has exceeded their KYC verification limit.
 */
export function kycLimitExceeded(message = "KYC limit exceeded", details?: unknown): AppError {
  return new AppError(message, ErrorCode.KYC_LIMIT_EXCEEDED, 403, details);
}

// ─── Type guard ───────────────────────────────────────────────────────────────

/** Narrows an unknown thrown value to AppError. */
export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}
