'use client';

import { useEffect, useState } from 'react';

export interface GracePeriodCountdownProps {
  /** ISO timestamp (or Date) when the grace period expires. */
  expiresAt: string | Date;
  /** Optional callback fired once when the countdown reaches zero. */
  onExpire?: () => void;
  /** Optional className for layout customization. */
  className?: string;
}

interface RemainingTime {
  totalMs: number;
  hours: number;
  minutes: number;
  seconds: number;
  expired: boolean;
}

function computeRemaining(expiresAtMs: number, nowMs: number): RemainingTime {
  const totalMs = expiresAtMs - nowMs;
  if (totalMs <= 0) {
    return { totalMs: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
  }
  const totalSeconds = Math.floor(totalMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { totalMs, hours, minutes, seconds, expired: false };
}

function pad(value: number): string {
  return value.toString().padStart(2, '0');
}

export default function GracePeriodCountdown({
  expiresAt,
  onExpire,
  className,
}: GracePeriodCountdownProps) {
  const expiresAtMs = expiresAt instanceof Date ? expiresAt.getTime() : new Date(expiresAt).getTime();

  const [remaining, setRemaining] = useState<RemainingTime>(() =>
    computeRemaining(expiresAtMs, Date.now()),
  );

  useEffect(() => {
    if (Number.isNaN(expiresAtMs)) {
      return;
    }

    setRemaining(computeRemaining(expiresAtMs, Date.now()));

    const interval = setInterval(() => {
      const next = computeRemaining(expiresAtMs, Date.now());
      setRemaining(next);
      if (next.expired) {
        clearInterval(interval);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [expiresAtMs]);

  useEffect(() => {
    if (remaining.expired && onExpire) {
      onExpire();
    }
  }, [remaining.expired, onExpire]);

  if (Number.isNaN(expiresAtMs)) {
    return null;
  }

  if (remaining.expired) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`rounded-md border border-orange-400 bg-orange-50 px-4 py-3 text-orange-700 ${className ?? ''}`}
      >
        <p className="font-semibold">Grace period expired</p>
        <p className="text-sm">
          Your grace period has ended. Your membership is now suspended until your contribution is
          received.
        </p>
      </div>
    );
  }

  const timeLabel = `${pad(remaining.hours)}:${pad(remaining.minutes)}:${pad(remaining.seconds)}`;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={`rounded-md border border-orange-400 bg-orange-50 px-4 py-3 text-orange-700 ${className ?? ''}`}
    >
      <p className="font-semibold">Grace period active</p>
      <p className="text-sm">
        You missed a contribution. You will be suspended when the grace period expires in{' '}
        <span className="font-mono font-bold tabular-nums" aria-label={`${remaining.hours} hours, ${remaining.minutes} minutes, ${remaining.seconds} seconds remaining`}>
          {timeLabel}
        </span>
        .
      </p>
    </div>
  );
}