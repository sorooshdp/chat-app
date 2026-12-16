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

      if (!onlineUsers.has(userId)) onlineUsers.set(userId, new Set());
      onlineUsers.get(userId)!.add(socket.id);

      socket.join(`user:${userId}`);

      io!.emit("presence:online", { userId });

      void (async () => {
        try {
          await db.query(
            `UPDATE users SET status = 'online', last_seen = NOW() WHERE id = $1`,
            [userId],
          );
          console.log(`User ${userId} marked online`);
        } catch (error) {
          console.error(`Failed to mark user ${userId} online:`, error);
        }
      })();

      socket.emit("presence:list", { onlineUserIds: getOnlineUserIds() });
    }

    socket.on("join:conversation", async (payload: unknown) => {
      const conversationId = parseConversationId(payload);
      if (!socket.user || !conversationId) return;

      try {
        if (!(await isConversationParticipant(conversationId, socket.user.id))) {
          socket.emit("error", {
            message: "Not authorized to join this conversation",
          });
          return;
        }

        const roomName = `conversation:${conversationId}`;
        socket.join(roomName);
        console.log(`User ${socket.user.id} joined ${roomName}`);
      } catch (error) {
        console.error("Error joining conversation:", error);
      }
    });

    socket.on("leave:conversation", (payload: unknown) => {
      const conversationId = parseConversationId(payload);
      if (!conversationId) return;
      const roomName = `conversation:${conversationId}`;
      socket.leave(roomName);
      console.log(`User ${socket.user?.id} left ${roomName}`);
    });

    socket.on("conversation:markRead", async (payload: unknown) => {
      const conversationId = parseConversationId(payload);
      if (!socket.user || !conversationId) return;

      const rawUpTo =
        typeof payload === "object" && payload !== null
          ? (payload as Record<string, unknown>).upToMessageId
          : undefined;
      const requestedUpTo =
        rawUpTo === undefined || rawUpTo === null ? null : toPositiveInt(rawUpTo);
      if (rawUpTo !== undefined && rawUpTo !== null && requestedUpTo === null) {
        return;
      }

      const roomName = `conversation:${conversationId}`;
      try {
        if (
          !socket.rooms.has(roomName) &&
          !(await isConversationParticipant(conversationId, socket.user.id))
        ) {
          return;
        }

        await db.query(
          `UPDATE messages
           SET is_read = TRUE
           WHERE conversation_id = $1
             AND sender_id <> $2
             AND is_read = FALSE
             AND ($3::int IS NULL OR id <= $3)`,
          [conversationId, socket.user.id, requestedUpTo],
        );

        let upToMessageId = requestedUpTo;
        if (upToMessageId === null) {
          const { rows: maxRows } = await db.query<{ max_id: number | string | null }>(
            `SELECT MAX(id) AS max_id FROM messages WHERE conversation_id = $1`,
            [conversationId],
          );
          upToMessageId = toPositiveInt(maxRows[0]?.max_id ?? null) ?? null;
        }

        // Deliver to each participant's personal room rather than the
        // conversation room: the sender may be viewing another chat, and
        // their other tabs should get the receipt too.
        const { rows: participantRows } = await db.query<{ user_id: number }>(
          `SELECT user_id FROM conversation_participants WHERE conversation_id = $1`,
          [conversationId],
        );
        for (const participant of participantRows) {
          if (participant.user_id === socket.user.id) continue;
          io!.to(`user:${participant.user_id}`).emit("messages:read", {
            conversationId,
            readBy: socket.user.id,
            upToMessageId,
          });
        }
      } catch (error) {
        console.error("Error marking messages as read:", error);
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
                  `UPDATE users SET status = 'offline', last_seen = NOW() WHERE id = $1`,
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