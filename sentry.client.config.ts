import * as Sentry from "@sentry/nextjs";
import { redactSentryEvent } from "@/lib/telemetry-redaction";

/**
 * Read the current request/correlation ID from the browser.
 *
 * The backend returns `X-Request-ID` on every API response (#611). We capture
 * the most recent value so client-side Sentry events can be tagged with it.
 */
function getCurrentRequestId(): string | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }

  try {
    const stored = window.sessionStorage?.getItem("x-request-id");
    if (stored) {
      return stored;
    }
  } catch {
    // sessionStorage may be unavailable (privacy mode, SSR, etc.)
  }

  try {
    const match = document.cookie
      .split("; ")
      .find((row) => row.startsWith("x-request-id="));
    if (match) {
      return decodeURIComponent(match.split("=").slice(1).join("="));
    }
  } catch {
    // ignore cookie access errors
  }

  return undefined;
}

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NODE_ENV,
  tracesSampleRate: process.env.NODE_ENV === "production" ? 0.2 : 1.0,
  replaysOnErrorSampleRate: 1.0,
  replaysSessionSampleRate: 0.05,
  integrations: [Sentry.replayIntegration()],
  // Strip PII / financial / operational data before every event is sent (#106)
  // and tag events with the current request/correlation ID (#611).
  beforeSend: (event, hint) => {
    const requestId = getCurrentRequestId();
    if (requestId) {
      event.tags = { ...event.tags, "request_id": requestId };
    }
    return redactSentryEvent(event, hint);
  },
  // Never attach user IP addresses or default user context
  sendDefaultPii: false,
});