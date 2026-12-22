import { AsyncLocalStorage } from "async_hooks";
import { randomUUID } from "crypto";

const store = new AsyncLocalStorage<{ correlationId: string }>();

export function runWithCorrelationId<T>(correlationId: string, fn: () => T): T {
  return store.run({ correlationId }, fn);
}

export function getCorrelationId(): string | undefined {
  return store.getStore()?.correlationId;
}

/**
 * Returns the correlation ID for the current async context, generating and
 * storing a new one if none is present. Useful for middleware and error
 * handlers that need to attach `X-Request-ID` to responses.
 */
export function ensureCorrelationId(): string {
  const existing = store.getStore();
  if (existing?.correlationId) {
    return existing.correlationId;
  }
  const correlationId = randomUUID();
  store.enterWith({ correlationId });
  return correlationId;
}

/**
 * Returns the correlation ID for the current async context, or generates a
 * new one without persisting it to the store. Intended for response headers
 * where a best-effort ID is required even outside a correlation context.
 */
export function getOrCreateCorrelationId(): string {
  return getCorrelationId() ?? randomUUID();
}