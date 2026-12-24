"use client";

import { useEffect, useState } from "react";

/**
 * "Last updated X minutes ago" badge shown over cached / stale data
 * (issue #404).
 */
export function formatLastUpdated(cachedAt: number, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - cachedAt) / 60_000));
  if (minutes < 1) return "Last updated just now";
  if (minutes < 60) return `Last updated ${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  return `Last updated ${hours} hour${hours === 1 ? "" : "s"} ago`;
}

interface Props {
  cachedAt: number | null;
  isStale: boolean;
  isOffline?: boolean;
}

export function LastUpdatedNotice({ cachedAt, isStale, isOffline }: Props) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  if (!cachedAt || (!isStale && !isOffline)) return null;

  return (
    <p role="status" className="last-updated-notice" data-stale="true">
      {isOffline ? "Offline. " : ""}
      {formatLastUpdated(cachedAt, now)}
    </p>
  );
}
