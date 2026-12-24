# Real-Time Integration Guide for Frontend Developers

This guide walks you through adding a new real-time event type end-to-end: from defining the event and its payload, to emitting it from the server, to subscribing in the `useRealtimeUpdates` hook, to updating the UI.

For the architecture and design rationale behind the real-time layer, see:

- [`docs/realtime-updates.md`](./realtime-updates.md) — architecture, connection lifecycle, and event flow
- [`docs/realtime-integration-suite.md`](./realtime-integration-suite.md) — integration test suite and how real-time flows are tested

---

## Table of Contents

1. [Overview](#overview)
2. [Step 1: Define the Event Type and Payload](#step-1-define-the-event-type-and-payload)
3. [Step 2: Emit the Event from the Server](#step-2-emit-the-event-from-the-server)
4. [Step 3: Subscribe in the `useRealtimeUpdates` Hook](#step-3-subscribe-in-the-userealtimeupdates-hook)
5. [Step 4: Update the UI](#step-4-update-the-ui)
6. [Complete Worked Example: `new_message`](#complete-worked-example-new_message)
7. [Reconnection and Error Handling](#reconnection-and-error-handling)
8. [Testing Your New Event](#testing-your-new-event)
9. [Checklist](#checklist)

---

## Overview

Every real-time feature follows the same path:

```
Server action / service
        │
        ▼
broadcast helper (src/server/websocket.ts)
        │
        ▼
WebSocket connection  ──►  useRealtimeUpdates hook
                                   │
                                   ▼
                            React component
```

The key files involved:

| Layer | File |
| --- | --- |
| Event type definitions | `src/shared/realtime-events.ts` (or the shared types module used by your project) |
| Server broadcast helpers | `src/server/websocket.ts` |
| Client subscription hook | `src/hooks/useRealtimeUpdates.ts` |
| Consumer components | Your feature components |

> **Tip:** Before adding a new event, check whether an existing event already covers your use case. Reusing an event type with a `type` discriminator in the payload is often simpler than adding a new top-level event.

---

## Step 1: Define the Event Type and Payload

Real-time events are strongly typed so that the server and client agree on the shape of the payload. Add your event to the shared event map.

```ts
// src/shared/realtime-events.ts

export interface NewMessagePayload {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  body: string;
  createdAt: string; // ISO 8601
}

export interface RealtimeEventMap {
  // ...existing events
  new_message: NewMessagePayload;
}

export type RealtimeEventName = keyof RealtimeEventMap;

export type RealtimeEvent<K extends RealtimeEventName = RealtimeEventName> = {
  type: K;
  payload: RealtimeEventMap[K];
  timestamp: string;
};
```

Guidelines for payloads:

- **Keep payloads small.** Send IDs and the minimum data needed to render; let the client fetch full records if necessary.
- **Use ISO 8601 strings** for timestamps so they survive JSON serialization.
- **Never send secrets or PII** that the recipient isn't already authorized to see. The WebSocket channel is per-user; still, treat payloads as public to that user.
- **Make payloads additive.** Adding optional fields is safe; renaming or removing fields is a breaking change for clients.

---

## Step 2: Emit the Event from the Server

Server-side code emits events through the broadcast helpers in `src/server/websocket.ts`. Do not open raw sockets or write to the connection map directly.

```ts
// src/server/websocket.ts (existing helpers — for reference)

import type { RealtimeEvent, RealtimeEventName } from '../shared/realtime-events';

/**
 * Broadcast an event to every connection belonging to a specific user.
 */
export function broadcastToUser<K extends RealtimeEventName>(
  userId: string,
  type: K,
  payload: RealtimeEvent<K>['payload'],
): void {
  // ...existing implementation
}

/**
 * Broadcast an event to every connection subscribed to a room/channel.
 */
export function broadcastToRoom<K extends RealtimeEventName>(
  roomId: string,
  type: K,
  payload: RealtimeEvent<K>['payload'],
): void {
  // ...existing implementation
}
```

Call the appropriate helper from the service or route handler that performs the mutation. Emit **after** the database write succeeds so clients never see events for data that was rolled back.

```ts
// src/server/services/messages.ts

import { broadcastToRoom } from '../websocket';
import type { NewMessagePayload } from '../../shared/realtime-events';

export async function createMessage(input: {
  conversationId: string;
  senderId: string;
  senderName: string;
  body: string;
}): Promise<NewMessagePayload> {
  const message = await db.messages.insert({
    conversationId: input.conversationId,
    senderId: input.senderId,
    body: input.body,
  });

  const payload: NewMessagePayload = {
    id: message.id,
    conversationId: message.conversationId,
    senderId: input.senderId,
    senderName: input.senderName,
    body: message.body,
    createdAt: message.createdAt.toISOString(),
  };

  // Emit to everyone in the conversation room.
  broadcastToRoom(input.conversationId, 'new_message', payload);

  return payload;
}
```

**Which helper should I use?**

- `broadcastToUser` — events that only concern one user (e.g. a notification, a job status update).
- `broadcastToRoom` — events shared by a group (e.g. a conversation, a document being collaboratively edited).

If you need a new helper, add it to `src/server/websocket.ts` alongside the existing ones and keep the same typed signature pattern.

---

## Step 3: Subscribe in the `useRealtimeUpdates` Hook

The `useRealtimeUpdates` hook owns the WebSocket connection and exposes a typed subscription API. Components should never touch the socket directly.

```ts
// src/hooks/useRealtimeUpdates.ts (existing API — for reference)

export function useRealtimeUpdates(): {
  status: 'connecting' | 'connected' | 'reconnecting' | 'disconnected';
  subscribe: <K extends RealtimeEventName>(
    type: K,
    handler: (payload: RealtimeEventMap[K]) => void,
  ) => () => void;
  lastError: Error | null;
};
```

To consume a new event, call `subscribe` inside a `useEffect` and return the unsubscribe function. The hook handles dispatch by `type`, so you only receive events matching the type you asked for.

```tsx
// src/features/messages/useNewMessages.ts

import { useEffect } from 'react';
import { useRealtimeUpdates } from '../../hooks/useRealtimeUpdates';
import type { NewMessagePayload } from '../../shared/realtime-events';

export function useNewMessages(
  conversationId: string,
  onMessage: (message: NewMessagePayload) => void,
) {
  const { subscribe } = useRealtimeUpdates();

  useEffect(() => {
    const unsubscribe = subscribe('new_message', (payload) => {
      // Ignore messages for other conversations.
      if (payload.conversationId !== conversationId) return;
      onMessage(payload);
    });

    return unsubscribe;
  }, [subscribe, conversationId, onMessage]);
}
```

Notes:

- **Always return the unsubscribe function** from `useEffect`. Leaked subscriptions cause duplicate updates and memory growth.
- **Filter by room/entity ID** in the handler if the server broadcasts to a broader audience than the component cares about.
- **Keep handlers stable** (wrap `onMessage` in `useCallback` in the caller) to avoid re-subscribing on every render.
- If you add a new event type, no change to `useRealtimeUpdates` itself is required — the generic `subscribe` already accepts any key of `RealtimeEventMap`. Only extend the hook if you need new connection-level behavior.

---

## Step 4: Update the UI

Wire the subscription into your component and update local state. Prefer functional state updates and deduplicate by ID, since a message you sent yourself may arrive both from the mutation response and from the broadcast.

```tsx
// src/features/messages/MessageList.tsx

import { useCallback, useState } from 'react';
import { useNewMessages } from './useNewMessages';
import type { NewMessagePayload } from '../../shared/realtime-events';

export function MessageList({
  conversationId,
  initialMessages,
}: {
  conversationId: string;
  initialMessages: NewMessagePayload[];
}) {
  const [messages, setMessages] = useState<NewMessagePayload[]>(initialMessages);

  const handleIncoming = useCallback((incoming: NewMessagePayload) => {
    setMessages((prev) => {
      // Deduplicate: the sender may already have added this message optimistically.
      if (prev.some((m) => m.id === incoming.id)) return prev;
      return [...prev, incoming];
    });
  }, []);

  useNewMessages(conversationId, handleIncoming);

  return (
    <ul>
      {messages.map((m) => (
        <li key={m.id}>
          <strong>{m.senderName}:</strong> {m.body}
        </li>
      ))}
    </ul>
  );
}
```

---

## Complete Worked Example: `new_message`

Putting all four steps together for a "new message" real-time event:

### 1. Event definition

```ts
// src/shared/realtime-events.ts

export interface NewMessagePayload {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  body: string;
  createdAt: string;
}

export interface RealtimeEventMap {
  new_message: NewMessagePayload;
}
```

### 2. Server emit

```ts
// src/server/services/messages.ts

import { broadcastToRoom } from '../websocket';

export async function createMessage(input: {
  conversationId: string;
  senderId: string;
  senderName: string;
  body: string;
}) {
  const message = await db.messages.insert(input);

  broadcastToRoom(input.conversationId, 'new_message', {
    id: message.id,
    conversationId: message.conversationId,
    senderId: input.senderId,
    senderName: input.senderName,
    body: message.body,
    createdAt: message.createdAt.toISOString(),
  });

  return message;
}
```

### 3. Hook subscription

```tsx
// src/features/messages/useNewMessages.ts

import { useEffect } from 'react';
import { useRealtimeUpdates } from '../../hooks/useRealtimeUpdates';
import type { NewMessagePayload } from '../../shared/realtime-events';

export function useNewMessages(
  conversationId: string,
  onMessage: (message: NewMessagePayload) => void,
) {
  const { subscribe } = useRealtimeUpdates();

  useEffect(() => {
    return subscribe('new_message', (payload) => {
      if (payload.conversationId === conversationId) {
        onMessage(payload);
      }
    });
  }, [subscribe, conversationId, onMessage]);
}
```

### 4. Component update

```tsx
// src/features/messages/MessageList.tsx

import { useCallback, useState } from 'react';
import { useNewMessages } from './useNewMessages';
import type { NewMessagePayload } from '../../shared/realtime-events';

export function MessageList({
  conversationId,
  initialMessages,
}: {
  conversationId: string;
  initialMessages: NewMessagePayload[];
}) {
  const [messages, setMessages] = useState(initialMessages);

  const handleIncoming = useCallback((incoming: NewMessagePayload) => {
    setMessages((prev) =>
      prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming],
    );
  }, []);

  useNewMessages(conversationId, handleIncoming);

  return (
    <ul>
      {messages.map((m) => (
        <li key={m.id}>
          <strong>{m.senderName}:</strong> {m.body}
        </li>
      ))}
    </ul>
  );
}
```

---

## Reconnection and Error Handling

The `useRealtimeUpdates` hook manages the connection lifecycle, but components should still handle the states it exposes.

### Connection state

`useRealtimeUpdates()` returns a `status` value:

| Status | Meaning | What the UI should do |
| --- | --- | --- |
| `connecting` | Initial connection in progress | Show a subtle "Connecting…" indicator if the feature is critical |
| `connected` | Socket is open and subscribed | Normal operation |
| `reconnecting` | Connection dropped; retry in progress | Show a "Reconnecting…" banner; disable actions that require live updates if needed |
| `disconnected` | Gave up after retries, or auth failed | Show an error state with a manual retry button |

```tsx
export function RealtimeStatusBanner() {
  const { status, lastError } = useRealtimeUpdates();

  if (status === 'connected') return null;
  if (status === 'reconnecting') return <div role="status">Reconnecting…</div>;
  if (status === 'disconnected') {
    return (
      <div role="alert">
        Live updates are unavailable{lastError ? `: ${lastError.message}` : ''}.
      </div>
    );
  }
  return null;
}
```

### Retry and backoff

The hook retries automatically using exponential backoff with jitter (see `docs/realtime-updates.md` for the exact parameters). You should **not** implement your own reconnect loop in components — doing so creates competing connections.

If you need to tune backoff for a specific environment, adjust the constants in the hook rather than in consumer code.

### Handling missed events

Events emitted while the client was disconnected are **not** replayed automatically. When the connection is re-established, resynchronize state from the server:

```tsx
import { useEffect, useRef } from 'react';
import { useRealtimeUpdates } from '../../hooks/useRealtimeUpdates';

export function useResyncOnReconnect(refetch: () => Promise<void>) {
  const { status } = useRealtimeUpdates();
  const prevStatus = useRef(status);

  useEffect(() => {
    const wasDisconnected =
      prevStatus.current === 'reconnecting' || prevStatus.current === 'disconnected';

    if (status === 'connected' && wasDisconnected) {
      // Refetch the authoritative state after a reconnect.
      void refetch();
    }
    prevStatus.current = status;
  }, [status, refetch]);
}
```

Use this pattern for any list or detail view where missing an event would leave the UI stale. For high-frequency streams, consider fetching only changes since the last known timestamp.

### Authentication failures

If the WebSocket handshake fails because the session token is expired or invalid, the hook transitions to `disconnected` and sets `lastError`. Handle this by prompting re-authentication rather than retrying indefinitely:

```tsx
export function useRealtimeAuthGuard() {
  const { status, lastError } = useRealtimeUpdates();

  useEffect(() => {
    if (status === 'disconnected' && lastError?.name === 'AuthError') {
      // Redirect to login or refresh the session token.
      window.location.assign('/login?reason=session_expired');
    }
  }, [status, lastError]);
}
```

Never log tokens or full error objects that may contain credentials.

### Error handling in event handlers

Wrap handler logic that can throw (e.g. parsing, state updates) so one bad event doesn't break the subscription:

```tsx
useEffect(() => {
  return subscribe('new_message', (payload) => {
    try {
      handleMessage(payload);
    } catch (err) {
      console.error('Failed to handle new_message', err);
    }
  });
}, [subscribe, handleMessage]);
```

---

## Testing Your New Event

Real-time flows are covered by the integration suite described in [`docs/realtime-integration-suite.md`](./realtime-integration-suite.md). When adding an event:

1. **Server test** — assert that the service calls the broadcast helper with the expected type and payload after a successful write.
2. **Hook test** — render a component using `useRealtimeUpdates` with a mocked socket and assert the handler receives the event.
3. **Component test** — verify the UI updates and deduplicates correctly.

Example hook test sketch:

```tsx
import { renderHook, act } from '@testing-library/react';
import { useNewMessages } from './useNewMessages';

it('calls onMessage for matching conversation', () => {
  const onMessage = vi.fn();
  const { result } = renderHook(() => useNewMessages('conv-1', onMessage));

  act(() => {
    mockSocket.emit('new_message', {
      id: 'm1',
      conversationId: 'conv-1',
      senderId: 'u1',
      senderName: 'Ada',
      body: 'Hello',
      createdAt: new Date().toISOString(),
    });
  });

  expect(onMessage).toHaveBeenCalledTimes(1);
});
```

---

## Checklist

Before opening a PR for a new real-time event:

- [ ] Event type and payload added to the shared `RealtimeEventMap`
- [ ] Server emits via `broadcastToUser` / `broadcastToRoom` in `src/server/websocket.ts` **after** the write succeeds
- [ ] Hook subscription added with proper cleanup (unsubscribe returned from `useEffect`)
- [ ] Handler filters by room/entity ID where appropriate
- [ ] UI deduplicates events and handles `connecting` / `reconnecting` / `disconnected` states
- [ ] Resync-on-reconnect implemented for views that can go stale
- [ ] Auth failure path handled
- [ ] Server, hook, and component tests added
- [ ] Docs updated if the event has non-obvious semantics

For deeper background, see [`docs/realtime-updates.md`](./realtime-updates.md) and [`docs/realtime-integration-suite.md`](./realtime-integration-suite.md).