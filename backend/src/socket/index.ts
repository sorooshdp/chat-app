import { Server as SocketIOServer, Socket } from "socket.io";
import { Server as HTTPServer } from "http";
import jwt from "jsonwebtoken";
import db from "../db";
import { ConversationWithDetails, MessageWithSender } from "../types/database";
import { toPositiveInt } from "../utils/ids";

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is required");
  }
  return secret;
}

export function parseConversationId(payload: unknown): number | null {
  if (typeof payload !== "object" || payload === null) return null;
  // Clients hold conversation ids from JSON payloads, where bigint ids may
  // arrive as numeric strings, so accept both forms.
  return toPositiveInt((payload as Record<string, unknown>).conversationId);
}

interface AckResponse {
  ok: boolean;
}

/** Reply to an optional Socket.IO acknowledgement callback. */
function replyToAck(ack: unknown, response: AckResponse): void {
  if (typeof ack === "function") {
    (ack as (response: AckResponse) => void)(response);
  }
}

const JWT_SECRET = getJwtSecret();

interface AuthenticatedSocket extends Socket {
  user?: { id: number; email: string };
}

/** Payload for `conversation:update`. */
export interface OutgoingConversationUpdate {
  conversationId: number;
  lastMessage: {
    id?: number;
    content: string | null;
    created_at: string;
    sender_id: number;
    reply_to?: NonNullable<MessageWithSender["reply_to"]> | null;
    reply_to_id?: number | null;
  } | null;
  /** False for edits/deletes, which change the preview without a new unread. */
  incrementUnread?: boolean;
}

let io: SocketIOServer | null = null;

const onlineUsers = new Map<number, Set<string>>();

export function getIO(): SocketIOServer {
  if (!io) {
    throw new Error("Socket.IO not initialized");
  }
  return io;
}

export function isUserOnline(userId: number): boolean {
  const sockets = onlineUsers.get(userId);
  return !!sockets && sockets.size > 0;
}

export function getOnlineUserIds(): number[] {
  return Array.from(onlineUsers.keys()).filter((userId) => isUserOnline(userId));
}

async function isConversationParticipant(
  conversationId: number,
  userId: number,
): Promise<boolean> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM conversation_participants
     WHERE conversation_id = $1 AND user_id = $2
     LIMIT 1`,
    [conversationId, userId],
  );
  return rows.length > 0;
}

const allowedOrigins = (process.env.FRONTEND_URL || "http://localhost:3000,http://localhost:3001")
  .split(",")
  .map((origin) => origin.trim());

export function initializeSocket(httpServer: HTTPServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: allowedOrigins,
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  io.use((socket: AuthenticatedSocket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) return next(new Error("Authentication required"));

    try {
      const decoded = jwt.verify(token, JWT_SECRET) as {
        id?: unknown;
        email?: unknown;
      };
      // Tokens issued while the database used int8 ids carry the id as a string.
      const id = toPositiveInt(decoded.id);
      if (id === null || typeof decoded.email !== "string") {
        return next(new Error("Invalid token"));
      }
      socket.user = { id, email: decoded.email };
      next();
    } catch {
      return next(new Error("Invalid token"));
    }
  });

  io.on("connection", (socket: AuthenticatedSocket) => {
    console.log(`User connected: ${socket.user?.id}`);

    if (socket.user) {
      const userId = socket.user.id;
      socket.data.userId = userId;

      if (!onlineUsers.has(userId)) onlineUsers.set(userId, new Set());
      onlineUsers.get(userId)!.add(socket.id);

      socket.join(`user:${userId}`);

      io!.emit("presence:online", { userId });

      void (async () => {
        try {
          // Live presence is tracked in onlineUsers; status is the user's
          // profile status and must not be overwritten by connections.
          await db.query(
            `UPDATE users SET last_seen = NOW() WHERE id = $1`,
            [userId],
          );
          console.log(`User ${userId} marked online`);
        } catch (error) {
          console.error(`Failed to mark user ${userId} online:`, error);
        }
      })();

      socket.emit("presence:list", { onlineUserIds: getOnlineUserIds() });
    }

    socket.on("join:conversation", async (payload: unknown, ack?: unknown) => {
      const conversationId = parseConversationId(payload);
      if (!socket.user || !conversationId) {
        replyToAck(ack, { ok: false });
        return;
      }

      try {
        if (!(await isConversationParticipant(conversationId, socket.user.id))) {
          socket.emit("error", {
            message: "Not authorized to join this conversation",
          });
          replyToAck(ack, { ok: false });
          return;
        }

        const roomName = `conversation:${conversationId}`;
        await socket.join(roomName);
        console.log(`User ${socket.user.id} joined ${roomName}`);
        replyToAck(ack, { ok: true });
      } catch (error) {
        console.error("Error joining conversation:", error);
        replyToAck(ack, { ok: false });
      }
    });

    socket.on("leave:conversation", (payload: unknown) => {
      const conversationId = parseConversationId(payload);
      if (!conversationId) return;
      const roomName = `conversation:${conversationId}`;
      socket.leave(roomName);
      console.log(`User ${socket.user?.id} left ${roomName}`);
    });

    socket.on("conversation:markRead", async (payload: unknown, ack?: unknown) => {
      const conversationId = parseConversationId(payload);
      if (!socket.user || !conversationId) {
        replyToAck(ack, { ok: false });
        return;
      }

      const rawUpTo =
        typeof payload === "object" && payload !== null
          ? (payload as Record<string, unknown>).upToMessageId
          : undefined;
      const requestedUpTo =
        rawUpTo === undefined || rawUpTo === null ? null : toPositiveInt(rawUpTo);
      if (rawUpTo !== undefined && rawUpTo !== null && requestedUpTo === null) {
        replyToAck(ack, { ok: false });
        return;
      }

      try {
        const { rows: membershipRows } = await db.query<{
          last_read_message_id: number;
          max_id: number | string | null;
        }>(
          `SELECT cp.last_read_message_id,
                  (SELECT MAX(id) FROM messages WHERE conversation_id = cp.conversation_id) AS max_id
           FROM conversation_participants cp
           WHERE cp.conversation_id = $1 AND cp.user_id = $2
           LIMIT 1`,
          [conversationId, socket.user.id],
        );
        const membership = membershipRows[0];
        if (!membership) {
          replyToAck(ack, { ok: false });
          return;
        }

        const maxId = toPositiveInt(membership.max_id ?? null);
        if (maxId === null) {
          // Nothing to mark read; the client can drop this request.
          replyToAck(ack, { ok: true });
          return;
        }

        // Never read past the newest message, and never move backwards.
        const target = Math.min(requestedUpTo ?? maxId, maxId);
        const currentCursor = toPositiveInt(membership.last_read_message_id) ?? 0;
        if (target <= currentCursor) {
          replyToAck(ack, { ok: true });
          return;
        }

        const { rows: updatedRows } = await db.query<{ last_read_message_id: number }>(
          `UPDATE conversation_participants
           SET last_read_message_id = GREATEST(last_read_message_id, $3)
           WHERE conversation_id = $1
             AND user_id = $2
             AND last_read_message_id < $3
           RETURNING last_read_message_id`,
          [conversationId, socket.user.id, target],
        );
        const updated = updatedRows[0];
        if (!updated) {
          // Another request advanced the cursor past this target concurrently.
          replyToAck(ack, { ok: true });
          return;
        }
        const upToMessageId = toPositiveInt(updated.last_read_message_id) ?? target;

        // Deliver to every participant's personal room (including the
        // reader's other tabs) rather than the conversation room: the sender
        // may be viewing another chat.
        const { rows: participantRows } = await db.query<{ user_id: number }>(
          `SELECT user_id FROM conversation_participants WHERE conversation_id = $1`,
          [conversationId],
        );
        for (const participant of participantRows) {
          io!.to(`user:${participant.user_id}`).emit("messages:read", {
            conversationId,
            readBy: socket.user.id,
            upToMessageId,
          });
        }
        replyToAck(ack, { ok: true });
      } catch (error) {
        console.error("Error marking messages as read:", error);
        replyToAck(ack, { ok: false });
      }
    });

    socket.on("typing:start", (payload: unknown) => {
      const conversationId = parseConversationId(payload);
      if (!socket.user || !conversationId) return;
      const roomName = `conversation:${conversationId}`;
      if (!socket.rooms.has(roomName)) return;

      socket.to(roomName).emit("typing:start", {
        conversationId,
        userId: socket.user.id,
      });
    });

    socket.on("typing:stop", (payload: unknown) => {
      const conversationId = parseConversationId(payload);
      if (!socket.user || !conversationId) return;
      const roomName = `conversation:${conversationId}`;
      if (!socket.rooms.has(roomName)) return;

      socket.to(roomName).emit("typing:stop", {
        conversationId,
        userId: socket.user.id,
      });
    });

    socket.on("disconnect", () => {
      console.log(`User disconnected: ${socket.user?.id}`);

      if (socket.user) {
        const userId = socket.user.id;
        const userSockets = onlineUsers.get(userId);

        if (userSockets) {
          userSockets.delete(socket.id);

          if (userSockets.size === 0) {
            onlineUsers.delete(userId);
            io!.emit("presence:offline", { userId });

            void (async () => {
              try {
                await db.query(
                  `UPDATE users SET last_seen = NOW() WHERE id = $1`,
                  [userId],
                );
                console.log(`User ${userId} marked offline`);
              } catch (error) {
                console.error(`Failed to mark user ${userId} offline:`, error);
              }
            })();
          }
        }
      }
    });
  });

  console.log("Socket.IO initialized");
  return io;
}

export function emitNewMessage(conversationId: number, message: MessageWithSender): void {
  if (!io) {
    console.warn("Socket.IO not initialized, cannot emit message");
    return;
  }

  const roomName = `conversation:${conversationId}`;
  io.to(roomName).emit("message:new", message);

  const size = io.sockets.adapter.rooms.get(roomName)?.size ?? 0;
  console.log(`Emitted message:new to ${roomName} (${size} sockets)`);
}

export function emitConversationListUpdate(
  userIds: number[],
  conversationId: number,
  lastMessage: OutgoingConversationUpdate["lastMessage"],
  options?: { incrementUnread?: boolean },
): void {
  if (!io) {
    console.warn("Socket.IO not initialized, cannot emit conversation update");
    return;
  }

  userIds.forEach((userId) => {
    io!.to(`user:${userId}`).emit("conversation:update", {
      conversationId,
      lastMessage,
      incrementUnread: options?.incrementUnread !== false,
    });
  });
}

export function emitNewConversation(
  userId: number,
  conversation: ConversationWithDetails,
): void {
  if (!io) {
    console.warn("Socket.IO not initialized, cannot emit new conversation");
    return;
  }

  io.to(`user:${userId}`).emit("conversation:new", conversation);
  console.log(`Emitted conversation:new to user:${userId}`);
}

export function emitMessageUpdated(conversationId: number, message: MessageWithSender): void {
  if (!io) {
    console.warn("Socket.IO not initialized, cannot emit message update");
    return;
  }
  io.to(`conversation:${conversationId}`).emit("message:update", message);
}

export function emitMessageDeleted(conversationId: number, messageId: number): void {
  if (!io) {
    console.warn("Socket.IO not initialized, cannot emit message delete");
    return;
  }
  io.to(`conversation:${conversationId}`).emit("message:delete", {
    id: messageId,
  });
}

/** Send an updated conversation (viewer-specific) to one user's tabs. */
export function emitConversationDetails(
  userId: number,
  conversation: ConversationWithDetails,
): void {
  if (!io) {
    console.warn("Socket.IO not initialized, cannot emit conversation details");
    return;
  }
  io.to(`user:${userId}`).emit("conversation:details", conversation);
}

/** Tell one user's tabs to drop a conversation they can no longer access. */
export function emitConversationRemoved(userId: number, conversationId: number): void {
  if (!io) {
    console.warn("Socket.IO not initialized, cannot emit conversation removal");
    return;
  }
  io.to(`user:${userId}`).emit("conversation:removed", { conversationId });
}

/**
 * Immediately remove a user's open sockets from a conversation room so a
 * removed/leaving member stops receiving messages before they disconnect.
 */
export function removeUserFromConversationRoom(conversationId: number, userId: number): void {
  if (!io) return;
  const roomName = `conversation:${conversationId}`;
  for (const clientSocket of io.sockets.sockets.values()) {
    const authSocket = clientSocket as AuthenticatedSocket;
    if (authSocket.user?.id === userId && clientSocket.rooms.has(roomName)) {
      clientSocket.leave(roomName);
    }
  }
}