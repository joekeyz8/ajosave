/**
 * React hook for real-time updates via WebSocket
 *
 * Issue #405: when the WebSocket upgrade is rejected with 401 (expired auth
 * token) the hook refreshes the session, then reconnects using
 * useRealtimeReconnect's exponential backoff (max 30 s). `isReconnecting`
 * lets the UI show a "Reconnecting…" indicator during the gap.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";
import type { WebSocketEvents } from "@/server/websocket";
import { useRealtimeReconnect } from "./useRealtimeReconnect";

interface UseRealtimeUpdatesOptions {
  circleId?: string;
  userId?: string;
  onContributionConfirmed?: (_data: WebSocketEvents["contribution:confirmed"]) => void;
  onPayoutProcessed?: (_data: WebSocketEvents["payout:processed"]) => void;
  onCircleCompleted?: (_data: WebSocketEvents["circle:completed"]) => void;
  onCircleStarted?: (_data: WebSocketEvents["circle:started"]) => void;
  onChatMessage?: (_data: WebSocketEvents["chat:message"]) => void;
  /**
   * Refresh the auth session. Pass `refreshSession` from useSessionRefresh.
   * Defaults to re-fetching the next-auth session.
   */
  refreshSession?: () => Promise<void>;
}

/** True when a socket error indicates the auth token was rejected. */
export function isAuthError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { message?: string; data?: { status?: number; code?: number }; description?: number };
  if (e.data?.status === 401 || e.data?.code === 401 || e.description === 401) return true;
  const msg = (e.message ?? "").toLowerCase();
  return msg.includes("401") || msg.includes("unauthorized") || msg.includes("jwt expired") || msg.includes("token expired");
}

async function defaultRefreshSession(): Promise<void> {
  const { getSession } = await import("next-auth/react");
  await getSession();
}

async function getAccessToken(): Promise<string | undefined> {
  try {
    const { getSession } = await import("next-auth/react");
    const session = (await getSession()) as { accessToken?: string } | null;
    return session?.accessToken;
  } catch {
    return undefined;
  }
}

export function useRealtimeUpdates(options: UseRealtimeUpdatesOptions) {
  const {
    circleId,
    userId,
    onContributionConfirmed,
    onPayoutProcessed,
    onCircleCompleted,
    onCircleStarted,
    onChatMessage,
    refreshSession = defaultRefreshSession,
  } = options;

  const socketRef = useRef<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshingRef = useRef(false);

  const refreshSessionRef = useRef(refreshSession);
  refreshSessionRef.current = refreshSession;

  const connect = useCallback(() => {
    socketRef.current?.connect();
  }, []);

  const { reconnectStatus, retryInSeconds, reconnectAttempts, manualReconnect } =
    useRealtimeReconnect({ connect, isConnected, maxReconnectAttempts: 10 });

  useEffect(() => {
    // Initialize socket connection. Reconnection is driven by
    // useRealtimeReconnect so the backoff is applied consistently.
    const socket = io({
      path: "/api/socket",
      autoConnect: true,
      reconnection: false,
    });

    socketRef.current = socket;

    socket.on("connect", async () => {
      console.log("[realtime] Connected to WebSocket server");
      setIsConnected(true);
      setError(null);

      const token = await getAccessToken();
      socket.emit("authenticate", token ?? "");

      // Subscribe to circle updates
      if (circleId) {
        socket.emit("subscribe:circle", circleId);
      }

      // Subscribe to user updates
      if (userId) {
        socket.emit("subscribe:user", userId);
      }
    });

    socket.on("disconnect", () => {
      console.log("[realtime] Disconnected from WebSocket server");
      setIsConnected(false);
    });

    const handleAuthFailure = async () => {
      if (refreshingRef.current) return;
      refreshingRef.current = true;
      setIsConnected(false);
      try {
        await refreshSessionRef.current();
        // Reconnect with the fresh token (backoff handled by useRealtimeReconnect).
        socket.connect();
      } catch (refreshErr) {
        setError(refreshErr instanceof Error ? refreshErr.message : "Session refresh failed");
      } finally {
        refreshingRef.current = false;
      }
    };

    socket.on("connect_error", (err: Error) => {
      console.error("[realtime] WebSocket connect error:", err);
      setError(err.message);
      if (isAuthError(err)) void handleAuthFailure();
      else setIsConnected(false);
    });

    socket.on("error", (err: { message: string }) => {
      console.error("[realtime] WebSocket error:", err);
      setError(err.message);
      if (isAuthError(err)) void handleAuthFailure();
    });

    // Set up event listeners
    if (onContributionConfirmed) {
      socket.on("contribution:confirmed", onContributionConfirmed);
    }

    if (onPayoutProcessed) {
      socket.on("payout:processed", onPayoutProcessed);
    }

    if (onCircleCompleted) {
      socket.on("circle:completed", onCircleCompleted);
    }

    if (onCircleStarted) {
      socket.on("circle:started", onCircleStarted);
    }

    if (onChatMessage) {
      socket.on("chat:message", onChatMessage);
    }

    // Cleanup on unmount
    return () => {
      if (circleId) {
        socket.emit("unsubscribe:circle", circleId);
      }
      socket.disconnect();
    };
  }, [
    circleId,
    userId,
    onContributionConfirmed,
    onPayoutProcessed,
    onCircleCompleted,
    onCircleStarted,
    onChatMessage,
  ]);

  return {
    isConnected,
    error,
    socket: socketRef.current,
    reconnectStatus,
    reconnectAttempts,
    retryInSeconds,
    isReconnecting:
      !isConnected && (reconnectStatus === "connecting" || retryInSeconds !== null),
    manualReconnect,
  };
}
