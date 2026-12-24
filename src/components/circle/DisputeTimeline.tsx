'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRealtimeUpdates } from '@/hooks/useRealtimeUpdates';

export type DisputeTimelineEventType =
  | 'dispute_raised'
  | 'evidence_submitted'
  | 'review_started'
  | 'dispute_resolved'
  | 'note_added'
  | string;

export interface DisputeTimelineEvent {
  id: string;
  disputeId: string;
  type: DisputeTimelineEventType;
  createdAt: string;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  description?: string | null;
  note?: string | null;
  adminOnly?: boolean;
  metadata?: Record<string, unknown> | null;
}

export interface DisputeTimelineProps {
  disputeId: string;
  /** Whether the current viewer is an admin. Admin-only notes are hidden otherwise. */
  isAdmin?: boolean;
  /** Optional pre-fetched events; when provided, the initial fetch is skipped. */
  initialEvents?: DisputeTimelineEvent[];
  /** Optional API base path override. Defaults to `/api/disputes`. */
  apiBasePath?: string;
  className?: string;
}

const DEFAULT_API_BASE_PATH = '/api/disputes';

const EVENT_LABELS: Record<string, string> = {
  dispute_raised: 'Dispute raised',
  evidence_submitted: 'Evidence submitted',
  review_started: 'Review started',
  dispute_resolved: 'Dispute resolved',
  note_added: 'Note added',
};

const EVENT_ICON_STYLES: Record<string, string> = {
  dispute_raised: 'bg-amber-100 text-amber-700',
  evidence_submitted: 'bg-blue-100 text-blue-700',
  review_started: 'bg-purple-100 text-purple-700',
  dispute_resolved: 'bg-green-100 text-green-700',
  note_added: 'bg-gray-100 text-gray-700',
};

function getEventLabel(event: DisputeTimelineEvent): string {
  return EVENT_LABELS[event.type] ?? 'Timeline event';
}

function getEventDescription(event: DisputeTimelineEvent): string {
  if (event.description && event.description.trim().length > 0) {
    return event.description;
  }
  return getEventLabel(event);
}

function getActorLabel(event: DisputeTimelineEvent): string {
  if (event.actorName && event.actorName.trim().length > 0) {
    return event.actorName;
  }
  if (event.actorId) {
    return event.actorId;
  }
  return 'System';
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function sortChronologically(events: DisputeTimelineEvent[]): DisputeTimelineEvent[] {
  return [...events].sort((a, b) => {
    const timeA = new Date(a.createdAt).getTime();
    const timeB = new Date(b.createdAt).getTime();
    if (Number.isNaN(timeA) && Number.isNaN(timeB)) return 0;
    if (Number.isNaN(timeA)) return 1;
    if (Number.isNaN(timeB)) return -1;
    return timeA - timeB;
  });
}

function isAdminOnlyEvent(event: DisputeTimelineEvent): boolean {
  if (event.adminOnly) return true;
  if (event.type === 'note_added') return true;
  if (event.actorRole && event.actorRole.toLowerCase() === 'admin' && event.note) {
    return true;
  }
  return false;
}

export default function DisputeTimeline({
  disputeId,
  isAdmin = false,
  initialEvents,
  apiBasePath = DEFAULT_API_BASE_PATH,
  className = '',
}: DisputeTimelineProps) {
  const [events, setEvents] = useState<DisputeTimelineEvent[]>(() =>
    initialEvents ? sortChronologically(initialEvents) : []
  );
  const [isLoading, setIsLoading] = useState<boolean>(!initialEvents);
  const [error, setError] = useState<string | null>(null);
  const seenIdsRef = useRef<Set<string>>(
    new Set((initialEvents ?? []).map((event) => event.id))
  );

  const mergeEvents = useCallback((incoming: DisputeTimelineEvent[]) => {
    setEvents((prev) => {
      const next = [...prev];
      let changed = false;
      for (const event of incoming) {
        if (!event || !event.id) continue;
        if (seenIdsRef.current.has(event.id)) continue;
        seenIdsRef.current.add(event.id);
        next.push(event);
        changed = true;
      }
      return changed ? sortChronologically(next) : prev;
    });
  }, []);

  useEffect(() => {
    if (initialEvents) {
      seenIdsRef.current = new Set(initialEvents.map((event) => event.id));
      setEvents(sortChronologically(initialEvents));
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    async function loadEvents() {
      setIsLoading(true);
      setError(null);
      try {
        const response = await fetch(
          `${apiBasePath}/${encodeURIComponent(disputeId)}/timeline`,
          {
            method: 'GET',
            headers: { Accept: 'application/json' },
            credentials: 'same-origin',
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error(`Failed to load dispute timeline (${response.status})`);
        }

        const payload = await response.json();
        const rawEvents: DisputeTimelineEvent[] = Array.isArray(payload)
          ? payload
          : Array.isArray(payload?.events)
            ? payload.events
            : Array.isArray(payload?.data)
              ? payload.data
              : [];

        if (cancelled) return;

        seenIdsRef.current = new Set(rawEvents.map((event) => event.id));
        setEvents(sortChronologically(rawEvents));
      } catch (err) {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(
          err instanceof Error ? err.message : 'Failed to load dispute timeline'
        );
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    loadEvents();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [disputeId, apiBasePath, initialEvents]);

  const handleRealtimeEvent = useCallback(
    (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return;

      const record = payload as Record<string, unknown>;
      const candidate =
        (record.event as DisputeTimelineEvent | undefined) ??
        (record.timelineEvent as DisputeTimelineEvent | undefined) ??
        (record.data as DisputeTimelineEvent | undefined) ??
        (record as unknown as DisputeTimelineEvent);

      if (!candidate || typeof candidate !== 'object') return;
      if (!candidate.id || !candidate.type || !candidate.createdAt) return;
      if (candidate.disputeId && candidate.disputeId !== disputeId) return;

      mergeEvents([{ ...candidate, disputeId: candidate.disputeId ?? disputeId }]);
    },
    [disputeId, mergeEvents]
  );

  useRealtimeUpdates({
    channel: `dispute:${disputeId}`,
    events: [
      'dispute_timeline_event',
      'dispute_event',
      'dispute_updated',
    ],
    onEvent: handleRealtimeEvent,
  });

  const visibleEvents = useMemo(
    () => events.filter((event) => isAdmin || !isAdminOnlyEvent(event)),
    [events, isAdmin]
  );

  if (isLoading) {
    return (
      <div
        className={`rounded-lg border border-gray-200 bg-white p-4 ${className}`}
        role="status"
        aria-live="polite"
      >
        <p className="text-sm text-gray-500">Loading dispute timeline…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className={`rounded-lg border border-red-200 bg-red-50 p-4 ${className}`}
        role="alert"
      >
        <p className="text-sm text-red-700">{error}</p>
      </div>
    );
  }

  if (visibleEvents.length === 0) {
    return (
      <div
        className={`rounded-lg border border-gray-200 bg-white p-4 ${className}`}
      >
        <p className="text-sm text-gray-500">No timeline events yet.</p>
      </div>
    );
  }

  return (
    <section
      className={`rounded-lg border border-gray-200 bg-white p-4 ${className}`}
      aria-label="Dispute timeline"
    >
      <h2 className="mb-4 text-base font-semibold text-gray-900">
        Dispute Timeline
      </h2>
      <ol className="relative space-y-4 border-l border-gray-200 pl-6">
        {visibleEvents.map((event) => {
          const adminOnly = isAdminOnlyEvent(event);
          const iconStyle =
            EVENT_ICON_STYLES[event.type] ?? 'bg-gray-100 text-gray-700';
          return (
            <li key={event.id} className="relative">
              <span
                className={`absolute -left-[1.9rem] top-1 flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold ${iconStyle}`}
                aria-hidden="true"
              >
                {getEventLabel(event).charAt(0)}
              </span>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-sm font-medium text-gray-900">
                  {getEventLabel(event)}
                </span>
                {adminOnly && (
                  <span className="rounded bg-yellow-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-yellow-800">
                    Admin only
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-gray-700">
                {getEventDescription(event)}
              </p>
              {adminOnly && event.note && (
                <p className="mt-1 rounded bg-yellow-50 px-2 py-1 text-sm text-yellow-900">
                  {event.note}
                </p>
              )}
              <p className="mt-1 text-xs text-gray-500">
                <span>{getActorLabel(event)}</span>
                <span aria-hidden="true"> · </span>
                <time dateTime={event.createdAt}>
                  {formatTimestamp(event.createdAt)}
                </time>
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}