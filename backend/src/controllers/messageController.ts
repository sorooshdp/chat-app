import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/authMiddleware";
import { MessageService } from "../services/messageService";
import { emitNewMessage, emitConversationListUpdate, emitMessageUpdated, emitMessageDeleted } from "../socket";
import { toPositiveInt } from "../utils/ids";

/**
 * Parse an optional positive integer id from a JSON body.
 *
 * Returns `undefined` when the value is absent (no reply target), the parsed
 * number when valid, and `null` when the value is present but invalid.
 */
function parsePositiveInt(raw: unknown): number | undefined | null {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "number" && typeof raw !== "string") return null;
  return toPositiveInt(typeof raw === "string" ? raw.trim() : raw);
}

export class MessageController {
  /**
   * Refresh the sidebar preview after an edit or delete. Only the latest
   * message affects the preview, and these changes never add an unread badge.
   * Broadcast failures are logged so the edit/delete response still succeeds.
   */
  private static async broadcastPreviewUpdate(conversationId: number): Promise<void> {
    try {
      const lastMessage = await MessageService.getLastMessage(conversationId);
      const participantIds = await MessageService.getConversationParticipantIds(conversationId);
      emitConversationListUpdate(
        participantIds,
        conversationId,
        lastMessage
          ? {
              id: lastMessage.id,
              content: lastMessage.content,
              created_at: lastMessage.created_at,
              sender_id: lastMessage.sender_id,
              reply_to: lastMessage.reply_to,
              reply_to_id: lastMessage.reply_to_id,
            }
          : null,
        { incrementUnread: false },
      );
    } catch (error) {
      console.error("Failed to broadcast conversation preview update:", error);
    }
  }

  static async getMessages(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const conversationIdParam = req.params.conversationId;
      if (!conversationIdParam) {
        res.status(400).json({ error: "Conversation ID is required" });
        return;
      }

      const conversationId = parseInt(conversationIdParam);

      if (isNaN(conversationId)) {
        res.status(400).json({ error: "Invalid conversation ID" });
        return;
      }

      // Parse pagination params (clamped to prevent resource exhaustion)
      const rawLimit = parseInt(req.query.limit as string);
      const limit = Number.isNaN(rawLimit) ? 50 : Math.min(Math.max(rawLimit, 1), 100);

      const rawBefore = parseInt(req.query.before as string);
      const before = Number.isNaN(rawBefore) ? undefined : rawBefore;

      const messages = await MessageService.getConversationMessages(conversationId, req.user.id, limit, before);

      res.json({ messages, hasMore: messages.length === limit });
    } catch (error) {
      console.error("Error fetching messages:", error);
      const isAuthError = error instanceof Error && error.message.startsWith("Unauthorized");
      res.status(isAuthError ? 403 : 500).json({
        error: isAuthError ? "Not a participant of this conversation" : "Internal server error",
      });
    }
  }

  static async sendMessage(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const conversationIdParam = req.params.conversationId;
      if (!conversationIdParam) {
        res.status(400).json({ error: "Conversation ID is required" });
        return;
      }

      const conversationId = Number.parseInt(conversationIdParam, 10);
      const { content, replyToId } = req.body;

      if (isNaN(conversationId)) {
        res.status(400).json({ error: "Invalid conversation ID" });
        return;
      }

      if (!content || typeof content !== "string" || content.trim().length === 0) {
        res.status(400).json({ error: "Message content is required" });
        return;
      }

      if (content.trim().length > 5000) {
        res.status(400).json({ error: "Message too long (max 5000 characters)" });
        return;
      }

      // The client sends the parent id as a string; accept numbers too, but
      // reject anything that is not a positive integer instead of letting
      // NaN reach the insert and silently drop the reply.
      const parsedReplyToId = parsePositiveInt(replyToId);
      if (parsedReplyToId === null) {
        res.status(400).json({ error: "Invalid replyToId" });
        return;
      }

      const message = await MessageService.sendMessage(conversationId, req.user.id, content.trim(), parsedReplyToId);

      emitNewMessage(conversationId, message);

      const participantIds = await MessageService.getConversationParticipantIds(conversationId);
      emitConversationListUpdate(participantIds, conversationId, {
        id: message.id,
        content: message.content,
        created_at: message.created_at,
        sender_id: message.sender_id,
        reply_to: message.reply_to,
        reply_to_id: message.reply_to_id,
      });

      res.status(201).json({ message });
    } catch (error) {
      console.error("Error sending message:", error);
      const isAuthError = error instanceof Error && error.message.startsWith("Unauthorized");
      const isReplyTargetError =
        error instanceof Error && error.message.startsWith("Invalid replyToId");
      res.status(isAuthError ? 403 : isReplyTargetError ? 400 : 500).json({
        error: isAuthError
          ? "Not a participant of this conversation"
          : isReplyTargetError
            ? "The message you are replying to is not available in this conversation"
            : "Internal server error",
      });
    }
  }

  static async editMessage(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      const conversationId = Number.parseInt(req.params.conversationId ?? "", 10);
      const messageId = Number.parseInt(req.params.messageId ?? "", 10);
      const { content } = req.body;

      if (
        Number.isNaN(conversationId) ||
        Number.isNaN(messageId) ||
        typeof content !== "string" ||
        content.trim().length === 0 ||
        content.trim().length > 5000
      ) {
        res.status(400).json({ error: "Invalid data" });
        return;
      }

      const message = await MessageService.editMessage(conversationId, messageId, req.user.id, content.trim());
      emitMessageUpdated(message.conversation_id, message);
      await MessageController.broadcastPreviewUpdate(conversationId);
      res.json({ message });
    } catch {
      res.status(403).json({ error: "Failed to edit message" });
    }
  }

  static async deleteMessage(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      const messageId = parseInt(req.params.messageId!);
      const conversationId = parseInt(req.params.conversationId!);

      if (isNaN(messageId) || isNaN(conversationId)) {
        res.status(400).json({ error: "Invalid IDs" });
        return;
      }

      await MessageService.deleteMessage(conversationId, messageId, req.user.id);
      emitMessageDeleted(conversationId, messageId);
      await MessageController.broadcastPreviewUpdate(conversationId);
      res.json({ success: true });
    } catch (error) {
      res.status(403).json({ error: "Failed to delete message" });
    }
  }
}
