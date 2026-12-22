import * as Sentry from "@sentry/nextjs";
import { redactSentryEvent } from "@/lib/telemetry-redaction";
import { getCorrelationId } from "@/lib/correlation";

Sentry.init({
  dsn: process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NODE_ENV,
  tracesSampleRate: process.env.NODE_ENV === "production" ? 0.2 : 1.0,
  // Strip PII / financial / operational data before every event is sent (#106)
  // and tag every event with the request's correlation ID (#611)
  beforeSend: (event, hint) => {
    const correlationId = getCorrelationId();
    if (correlationId) {
      event.tags = { ...event.tags, request_id: correlationId };
    }
    return redactSentryEvent(event, hint);
  },
  // Never attach user IP addresses
  sendDefaultPii: false,
});