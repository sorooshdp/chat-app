import { io, Socket } from "socket.io-client";
import { getAuthToken } from "./utils/auth";
import { getApiBaseUrl } from "./utils/api-base";
import type { ConversationWithDetails, MessageWithSender } from "./types/api";

export interface TypingEvent {
  conversationId: number;
  userId: number;
}

export interface PresenceEvent {
  userId: number;
}

export interface PresenceListEvent {
  onlineUserIds: number[];
}

/** Payload emitted by the server on `conversation:update`. */
export interface ConversationUpdateEvent {
  conversationId: number;
  lastMessage: {
    id?: number;
    content: string | null;
    created_at: string;
    sender_id: number;
    sender?: {
      id: number;
      name: string | null;
      avatar_url: string | null;
    };
    reply_to?: { content: string | null; sender: { name: string | null } } | null;
    reply_to_id?: number | null;
  } | null;
  /** False when the update only refreshes the preview (edit/delete). */
  incrementUnread?: boolean;
}

export interface MessagesReadEvent {
  conversationId: number;
  readBy: number;
  /** Highest message id that was marked read; absent on older servers. */
  upToMessageId?: number | null;
}

export interface ConversationRemovedEvent {
  conversationId: number;
}

let socket: Socket | null = null;

/**
 * Rooms the client is logically subscribed to. Kept in a Set so that
 * after a reconnect (which drops all room memberships server-side),
 * we can re-join them automatically.
 */
const joinedRooms = new Set<number>();

/** Callbacks waiting for a specific conversation room to be acknowledged. */
const joinedRoomListeners = new Map<number, Set<() => void>>();

/** Callbacks notified whenever an existing socket reconnects. */
const reconnectListeners = new Set<() => void>();

interface PendingRead {
  /** Highest message id the user wants the server to mark as read. */
  requested: number;
  /** Message id currently awaiting a server ack, or null when idle. */
  inFlight: number | null;
}

/**
 * Read receipts that have not been acknowledged yet, keyed by conversation.
 * Keeping only the highest requested id collapses a burst of reads into one
 * request, and a reconnect can safely resend whatever is still unconfirmed.
 */
const pendingReads = new Map<number, PendingRead>();

/** Whether the current socket instance has connected at least once. */
let hasConnected = false;

/** Attached once, not per-socket-instance. */
let globalListenersAttached = false;

const isDev = process.env.NODE_ENV !== "production";

function log(...args: unknown[]): void {
  if (isDev) console.log(...args);
}

function warn(...args: unknown[]): void {
  if (isDev) console.warn(...args);
}

function notifyConversationJoined(conversationId: number): void {
  const listeners = joinedRoomListeners.get(conversationId);
  if (!listeners) return;

  for (const listener of [...listeners]) {
    listener();
  }
}

/**
 * Emit a join request and notify listeners once the server confirms the room
 * is active. The ack is the client's guarantee that no live message for this
 * conversation can slip through between fetching history and subscribing.
 */
function emitJoin(conversationId: number): void {
  if (!socket?.connected) return;

  socket.emit("join:conversation", { conversationId }, (response?: { ok?: boolean }) => {
    const joined = response?.ok === true && joinedRooms.has(conversationId);
    if (!joined) return;

    log(`Joined conversation room: ${conversationId}`);
    notifyConversationJoined(conversationId);
  });
}

function clearInFlightReads(): void {
  for (const pending of pendingReads.values()) {
    pending.inFlight = null;
  }
}

function flushPendingReads(): void {
  if (!socket?.connected) return;

  for (const [conversationId, pending] of pendingReads) {
    if (pending.inFlight !== null) continue;

    const target = pending.requested;
    pending.inFlight = target;
    socket.emit(
      "conversation:markRead",
      { conversationId, upToMessageId: target },
      (response?: { ok?: boolean }) => {
        const current = pendingReads.get(conversationId);
        // Ignore acks for requests that were cleared by a disconnect.
        if (!current || current.inFlight !== target) return;

        current.inFlight = null;
        if (response?.ok !== true) {
          // The server rejected the request (for example, membership was
          // revoked); sending the same request again would fail the same way.
          pendingReads.delete(conversationId);
          return;
        }

        if (current.requested <= target) {
          pendingReads.delete(conversationId);
          return;
        }

        // A newer message was marked read while this request was in flight.
        flushPendingReads();
      },
    );
  }
}

/**
 * Idempotent: returns the existing socket if connected, reconnects it
 * if disconnected, creates it otherwise. Throws only if no token exists.
 */
export function connectSocket(): Socket {
  const token = getAuthToken();

  if (!token) {
    throw new Error("No auth token available for socket connection");
  }

  // Already connected — keep the instance, refresh auth in case the
  // token rotated (e.g. after login refresh).
  if (socket?.connected) {
    socket.auth = { token };
    return socket;
  }

  // Exists but disconnected — update auth and reconnect the same instance.
  // Listeners registered against this instance remain valid.
  if (socket) {
    socket.auth = { token };
    socket.connect();
    return socket;
  }

  const newSocket = io(getApiBaseUrl(), {
    auth: { token },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    autoConnect: true,
    withCredentials: true,
  });
  socket = newSocket;
  hasConnected = false;

  if (isDev) {
    newSocket.onAny((event, ...args) => console.debug("[socket in]", event, args));
  }

  newSocket.on("connect", () => {
    const isReconnect = hasConnected;
    hasConnected = true;
    log(isReconnect ? "Socket reconnected:" : "Socket connected:", newSocket.id);

    clearInFlightReads();
    for (const conversationId of joinedRooms) {
      emitJoin(conversationId);
    }
    flushPendingReads();

    if (isReconnect) {
      for (const listener of [...reconnectListeners]) {
        listener();
      }
    }
  });

  newSocket.on("disconnect", (reason) => {
    log("Socket disconnected:", reason);
    clearInFlightReads();
  });

  newSocket.on("connect_error", (error) => {
    console.error("Socket connection error:", error.message);
  });

  attachGlobalRecoveryListeners();

  return newSocket;
}

/**
 * Reconnect on tab focus / network recovery. Socket.IO handles
 * reconnection on its own, but if the browser has suspended the tab
 * (mobile Safari, laptop sleep), the backoff timer can be very stale.
 */
function attachGlobalRecoveryListeners(): void {
  if (globalListenersAttached) return;
  if (typeof window === "undefined") return;
  globalListenersAttached = true;

  window.addEventListener("online", () => {
    if (!socket?.connected) {
      log("Network online — forcing socket reconnect");
      socket?.connect();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (
      document.visibilityState === "visible" &&
      socket &&
      !socket.connected
    ) {
      log("Tab visible — forcing socket reconnect");
      socket.connect();
    }
  });
}

export function disconnectSocket(): void {
  if (!socket) return;
  // Remove listeners first so any in-flight cleanup closures that
  // captured this instance are no-ops, then disconnect.
  socket.removeAllListeners();
  socket.disconnect();
  socket = null;
  joinedRooms.clear();
  pendingReads.clear();
  hasConnected = false;
}

/**
 * Join a conversation room. Safe to call before the socket is connected:
 * the id is recorded and the actual join happens on `connect`.
 *
 * The join is acknowledged by the server; subscribe with
 * `onConversationJoined` to know when live delivery for this room is active.
 */
export function joinConversation(conversationId: number): void {
  joinedRooms.add(conversationId);
  emitJoin(conversationId);
}

/**
 * Run `callback` every time the server confirms this room is joined, including
 * after reconnects. Use it to fetch anything sent while live delivery was off.
 */
export function onConversationJoined(conversationId: number, callback: () => void): () => void {
  let listeners = joinedRoomListeners.get(conversationId);
  if (!listeners) {
    listeners = new Set();
    joinedRoomListeners.set(conversationId, listeners);
  }
  listeners.add(callback);

  return () => {
    const current = joinedRoomListeners.get(conversationId);
    if (!current) return;
    current.delete(callback);
    if (current.size === 0) joinedRoomListeners.delete(conversationId);
  };
}

/**
 * Run `callback` after the socket reconnects (not on the initial connect).
 * Use it to refresh state that may have changed while the socket was offline.
 */
export function onSocketReconnect(callback: () => void): () => void {
  reconnectListeners.add(callback);
  return () => {
    reconnectListeners.delete(callback);
  };
}

export function leaveConversation(conversationId: number): void {
  joinedRooms.delete(conversationId);
  if (!socket?.connected) return;
  socket.emit("leave:conversation", { conversationId });
}

/**
 * Subscribe to a server event on the current socket instance. The cleanup
 * unsubscribes from that same instance, even if `socket` has been replaced.
 */
function subscribe<T>(event: string, callback: (payload: T) => void): () => void {
  const s = socket;
  if (!s) {
    warn(`Socket not initialized for ${event}`);
    return () => {};
  }
  s.on(event, callback);
  return () => {
    s.off(event, callback);
  };
}

export function onNewMessage(callback: (message: MessageWithSender) => void): () => void {
  return subscribe("message:new", callback);
}

export function onTypingStart(callback: (event: TypingEvent) => void): () => void {
  return subscribe("typing:start", callback);
}

export function onTypingStop(callback: (event: TypingEvent) => void): () => void {
  return subscribe("typing:stop", callback);
}

export function emitTypingStart(conversationId: number): void {
  if (!socket?.connected) return;
  socket.emit("typing:start", { conversationId });
}

export function emitTypingStop(conversationId: number): void {
  if (!socket?.connected) return;
  socket.emit("typing:stop", { conversationId });
}

export function onConversationUpdate(
  callback: (event: ConversationUpdateEvent) => void,
): () => void {
  return subscribe("conversation:update", callback);
}

export function onNewConversation(
  callback: (conversation: ConversationWithDetails) => void,
): () => void {
  return subscribe("conversation:new", callback);
}

export function onConversationDetails(
  callback: (conversation: ConversationWithDetails) => void,
): () => void {
  return subscribe("conversation:details", callback);
}

export function onConversationRemoved(
  callback: (event: ConversationRemovedEvent) => void,
): () => void {
  return subscribe("conversation:removed", callback);
}

export function onPresenceOnline(callback: (event: PresenceEvent) => void): () => void {
  return subscribe("presence:online", callback);
}

export function onPresenceOffline(callback: (event: PresenceEvent) => void): () => void {
  return subscribe("presence:offline", callback);
}

export function onPresenceList(callback: (event: PresenceListEvent) => void): () => void {
  return subscribe("presence:list", callback);
}

/**
 * Mark the conversation read up to `upToMessageId`. Safe to call while
 * disconnected: the highest requested id per conversation is queued and sent
 * once the socket connects, then retried after a reconnect until acked.
 */
export function markConversationRead(conversationId: number, upToMessageId: number): void {
  const pending = pendingReads.get(conversationId);
  if (pending) {
    pending.requested = Math.max(pending.requested, upToMessageId);
  } else {
    pendingReads.set(conversationId, { requested: upToMessageId, inFlight: null });
  }
  flushPendingReads();
}

export function onMessagesRead(callback: (event: MessagesReadEvent) => void): () => void {
  return subscribe("messages:read", callback);
}

export function onMessageUpdated(callback: (message: MessageWithSender) => void): () => void {
  return subscribe("message:update", callback);
}

export function onMessageDeleted(callback: (data: { id: string | number }) => void): () => void {
  return subscribe("message:delete", callback);
}