"use client";

/**
 * Offline-aware circle data hooks (issue #404).
 *
 * Wraps useOfflineCache so the circle list and circle detail views keep
 * rendering cached data when the device goes offline mid-session. Cached
 * entries older than 24 hours are discarded. Write operations (contribute,
 * join) go through `sendOrQueue` and are replayed on reconnect.
 */

import { useEffect } from "react";
import { useOfflineCache, CACHE_MAX_AGE_MS } from "./useOfflineCache";
import { installOfflineQueueReplay, sendOrQueue } from "@/lib/offlineQueue";
import type { Circle } from "@/types";

function unwrap<T>(json: unknown): T | null {
  if (json && typeof json === "object" && "data" in (json as object)) {
    return (json as { data: T }).data;
  }
  return (json as T) ?? null;
}

export function useOfflineCircleList(query = "") {
  useEffect(() => installOfflineQueueReplay(), []);
  const result = useOfflineCache<unknown>(
    `/api/v1/circles${query ? `?${query}` : ""}`,
    `circles-list:${query}`,
    { maxAgeMs: CACHE_MAX_AGE_MS },
  );
  const raw = unwrap<unknown>(result.data);
  const items = Array.isArray(raw)
    ? raw
    : (raw as { items?: Circle[] } | null)?.items ?? [];
  return { ...result, circles: items as Circle[] };
}

export function useOfflineCircleDetail(circleId: string | undefined) {
  useEffect(() => installOfflineQueueReplay(), []);
  const result = useOfflineCache<unknown>(
    `/api/v1/circles/${circleId}`,
    `circle-detail:${circleId}`,
    { enabled: Boolean(circleId), maxAgeMs: CACHE_MAX_AGE_MS },
  );
  return { ...result, circle: unwrap<Circle>(result.data) };
}

/** Contribute to a circle, queuing the request if offline. */
export function contributeOrQueue(circleId: string, body: unknown) {
  return sendOrQueue({
    kind: "contribute",
    url: `/api/v1/circles/${circleId}/contribute`,
    method: "POST",
    body,
  });
}

/** Join a circle, queuing the request if offline. */
export function joinOrQueue(circleId: string, body?: unknown) {
  return sendOrQueue({
    kind: "join",
    url: `/api/v1/circles/${circleId}/join`,
    method: "POST",
    body,
  });
}
