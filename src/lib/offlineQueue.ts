/**
 * offlineQueue.ts — queue write operations made while offline and replay them
 * once connectivity returns (issue #404).
 *
 * Queued operations are persisted to localStorage so they survive a page
 * reload. Each entry is a plain fetch request description; replay sends them
 * in FIFO order and keeps any that fail so they can be retried later.
 */

const QUEUE_KEY = "ajosave:offline-queue:v1";

export type QueuedOperationKind = "contribute" | "join" | "other";

export interface QueuedOperation {
  id: string;
  kind: QueuedOperationKind;
  url: string;
  method: string;
  body?: unknown;
  queuedAt: number;
}

function readQueue(): QueuedOperation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? (JSON.parse(raw) as QueuedOperation[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: QueuedOperation[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // quota / unavailable – nothing we can do
  }
}

export function getQueuedOperations(): QueuedOperation[] {
  return readQueue();
}

export function enqueueOperation(
  op: Omit<QueuedOperation, "id" | "queuedAt">,
): QueuedOperation {
  const entry: QueuedOperation = {
    ...op,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    queuedAt: Date.now(),
  };
  writeQueue([...readQueue(), entry]);
  return entry;
}

/**
 * Replay all queued operations in order. Operations that succeed (2xx) or
 * fail permanently (4xx other than 408/429) are removed; network errors and
 * 5xx responses are kept for the next replay.
 *
 * @returns number of operations successfully replayed.
 */
export async function replayQueuedOperations(
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  const queue = readQueue();
  if (queue.length === 0) return 0;

  const remaining: QueuedOperation[] = [];
  let replayed = 0;

  for (const op of queue) {
    try {
      const res = await fetchImpl(op.url, {
        method: op.method,
        headers: { "Content-Type": "application/json" },
        body: op.body === undefined ? undefined : JSON.stringify(op.body),
      });
      if (res.ok) {
        replayed += 1;
      } else if (res.status >= 500 || res.status === 408 || res.status === 429) {
        remaining.push(op);
      }
    } catch {
      remaining.push(op);
    }
  }

  writeQueue(remaining);
  return replayed;
}

/**
 * Send a write request, or queue it when the device is offline / the network
 * request fails. Resolves to `{ queued: true }` when deferred.
 */
export async function sendOrQueue(
  op: Omit<QueuedOperation, "id" | "queuedAt">,
  fetchImpl: typeof fetch = fetch,
): Promise<{ queued: boolean; response?: Response }> {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (offline) {
    enqueueOperation(op);
    return { queued: true };
  }
  try {
    const response = await fetchImpl(op.url, {
      method: op.method,
      headers: { "Content-Type": "application/json" },
      body: op.body === undefined ? undefined : JSON.stringify(op.body),
    });
    return { queued: false, response };
  } catch {
    enqueueOperation(op);
    return { queued: true };
  }
}

let listenerInstalled = false;

/** Install a single window "online" listener that replays the queue. */
export function installOfflineQueueReplay(): void {
  if (listenerInstalled || typeof window === "undefined") return;
  listenerInstalled = true;
  window.addEventListener("online", () => {
    void replayQueuedOperations();
  });
  if (navigator.onLine) void replayQueuedOperations();
}
