/**
 * Middleware to track session activity on authenticated requests.
 * This should be called on API routes that require authentication.
 */
import { getToken } from "next-auth/jwt";
import type { NextRequest } from "next/server";
import {
  updateSessionActivity,
  hashToken,
  createSession,
  isSessionRevoked,
} from "./sessions";

/**
 * Track session activity for authenticated requests
 * Call this in API routes after verifying authentication
 */
export async function trackSessionActivity(req: NextRequest): Promise<void> {
  try {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    
    if (!token?.sessionId) {
      return; // No session to track
    }

    // Hash the session ID to use as token hash
    const tokenHash = hashToken(token.sessionId as string);
    
    // Update last active timestamp
    await updateSessionActivity(tokenHash);
  } catch (error) {
    // Don't fail the request if session tracking fails
    console.error("[session-middleware] Failed to track session activity:", error);
  }
}

/**
 * Initialize session on login
 * Call this after successful authentication
 */
export async function initializeSession(
  req: NextRequest,
  userId: string,
  sessionId: string,
  expiresAt: Date
): Promise<void> {
  try {
    const tokenHash = hashToken(sessionId);
    await createSession(userId, tokenHash, req, expiresAt);
  } catch (error) {
    console.error("[session-middleware] Failed to initialize session:", error);
    throw error;
  }
}

/**
 * Return the current session id from the request's auth token, if any.
 * Useful for API handlers that need to identify the caller's own session
 * (e.g. "log out all other sessions").
 */
export async function getCurrentSessionId(req: NextRequest): Promise<string | null> {
  try {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    const sessionId = token?.sessionId;
    return typeof sessionId === "string" && sessionId.length > 0 ? sessionId : null;
  } catch (error) {
    console.error("[session-middleware] Failed to read current session id:", error);
    return null;
  }
}

/**
 * Validate that the request's session is still active.
 * Returns true when the request carries a session id that has not been revoked.
 * Returns false when the session is missing or has been revoked, so callers can
 * reject the request immediately (revocation takes effect on the next request).
 */
export async function validateSession(req: NextRequest): Promise<boolean> {
  try {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    const sessionId = token?.sessionId;

    if (typeof sessionId !== "string" || sessionId.length === 0) {
      return false; // No session on the token
    }

    const tokenHash = hashToken(sessionId);
    const revoked = await isSessionRevoked(tokenHash);

    return !revoked;
  } catch (error) {
    console.error("[session-middleware] Failed to validate session:", error);
    // Fail closed: if we cannot verify the session, treat it as invalid.
    return false;
  }
}

/**
 * Guard for API routes: validates the session and tracks activity.
 * Returns the current session id when valid, or null when the session is
 * missing or revoked (callers should respond with 401).
 */
export async function requireActiveSession(req: NextRequest): Promise<string | null> {
  const sessionId = await getCurrentSessionId(req);
  if (!sessionId) {
    return null;
  }

  const tokenHash = hashToken(sessionId);
  const revoked = await isSessionRevoked(tokenHash);
  if (revoked) {
    return null;
  }

  try {
    await updateSessionActivity(tokenHash);
  } catch (error) {
    // Don't fail the request if session tracking fails
    console.error("[session-middleware] Failed to track session activity:", error);
  }

  return sessionId;
}