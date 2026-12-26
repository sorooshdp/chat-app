import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/authMiddleware";
import {
  ConversationService,
  ConversationServiceError,
} from "../services/conversationService";
import { MessageService } from "../services/messageService";
import {
  emitConversationDetails,
  emitConversationRemoved,
  emitNewConversation,
  removeUserFromConversationRoom,
} from "../socket";

function parseConversationId(raw: string | undefined): number | null {
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed <= 0 ? null : parsed;
}

function parseUserId(raw: string | undefined): number | null {
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed <= 0 ? null : parsed;
}

function respondWithError(res: Response, error: unknown, context: string): void {
  if (error instanceof ConversationServiceError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  console.error(`${context}:`, error);
  res.status(500).json({ error: "Internal server error" });
}

export class ConversationController {
  static async getConversations(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const conversations = await ConversationService.getUserConversations(req.user.id);
      res.json({ conversations });
    } catch (error) {
      console.error("Error fetching conversations:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }

  static async createConversation(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const { participantIds, type, name } = req.body ?? {};

      if (!participantIds || !Array.isArray(participantIds)) {
        res.status(400).json({ error: "Invalid participant list" });
        return;
      }

      if (!["dm", "group"].includes(type)) {
        res.status(400).json({ error: "Invalid conversation type" });
        return;
      }

      const conversationId = await ConversationService.createConversation(
        req.user.id,
        participantIds,
        type,
        name,
      );

      const conversations = await ConversationService.getUserConversations(req.user.id);
      const newConversation = conversations.find((c) => c.id === conversationId);

      // Let every participant see the new conversation immediately, even
      // before anyone sends a message. Each recipient gets the conversation
      // from their own perspective (participants excludes the viewer), and
      // the creator's other tabs stay in sync; clients ignore ids they already
      // have. A broadcast failure must not fail the creation request.
      try {
        const participantIds = await MessageService.getConversationParticipantIds(conversationId);
        for (const participantId of participantIds) {
          const payload =
            participantId === req.user.id
              ? newConversation
              : await ConversationService.getConversationById(conversationId, participantId);
          if (payload) emitNewConversation(participantId, payload);
        }
      } catch (broadcastError) {
        console.error("Failed to broadcast new conversation:", broadcastError);
      }

      res.status(201).json({
        conversationId,
        conversation: newConversation,
      });
    } catch (error) {
      if (error instanceof ConversationServiceError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      console.error("Error creating conversation:", error);
      const message =
        error instanceof Error ? error.message : "Failed to create conversation";
      res.status(400).json({ error: message });
    }
  }

  static async getConversationById(req: AuthenticatedRequest, res: Response): Promise<void> {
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
      if (Number.isNaN(conversationId)) {
        res.status(400).json({ error: "Invalid conversation ID" });
        return;
      }

      const conversation = await ConversationService.getConversationById(conversationId, req.user.id);

      if (!conversation) {
        res.status(404).json({ error: "Conversation not found" });
        return;
      }

      res.json({ conversation });
    } catch (error) {
      console.error("Error fetching conversation:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }

  static async renameGroup(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const conversationId = parseConversationId(req.params.conversationId);
      if (conversationId === null) {
        res.status(400).json({ error: "Invalid conversation ID" });
        return;
      }

      await ConversationService.renameGroup(conversationId, req.user.id, req.body?.name);

      const participantIds = await MessageService.getConversationParticipantIds(conversationId);
      await ConversationController.broadcastDetails(conversationId, participantIds);

      const conversation = await ConversationService.getConversationById(
        conversationId,
        req.user.id,
      );
      res.json({ conversation });
    } catch (error) {
      respondWithError(res, error, "Error renaming group");
    }
  }

  static async addGroupParticipants(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const conversationId = parseConversationId(req.params.conversationId);
      if (conversationId === null) {
        res.status(400).json({ error: "Invalid conversation ID" });
        return;
      }

      const rawParticipantIds = req.body?.participantIds;
      if (!Array.isArray(rawParticipantIds)) {
        res.status(400).json({ error: "Invalid participant list" });
        return;
      }

      const result = await ConversationService.addGroupParticipants(
        conversationId,
        req.user.id,
        rawParticipantIds,
      );

      // New members get `conversation:new`; existing members get the updated
      // details. Broadcast failures must not fail the request.
      try {
        const added = new Set(result.addedUserIds);
        for (const participantId of result.participantIds) {
          const payload = await ConversationService.getConversationById(
            conversationId,
            participantId,
          );
          if (!payload) continue;
          if (added.has(participantId)) {
            emitNewConversation(participantId, payload);
          } else {
            emitConversationDetails(participantId, payload);
          }
        }
      } catch (broadcastError) {
        console.error("Failed to broadcast group membership change:", broadcastError);
      }

      const conversation = await ConversationService.getConversationById(
        conversationId,
        req.user.id,
      );
      res.json({ conversation });
    } catch (error) {
      respondWithError(res, error, "Error adding group participants");
    }
  }

  static async removeGroupParticipant(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const conversationId = parseConversationId(req.params.conversationId);
      if (conversationId === null) {
        res.status(400).json({ error: "Invalid conversation ID" });
        return;
      }

      const targetUserId = parseUserId(req.params.userId);
      if (targetUserId === null) {
        res.status(400).json({ error: "Invalid user ID" });
        return;
      }

      const result = await ConversationService.removeGroupParticipant(
        conversationId,
        req.user.id,
        targetUserId,
      );

      // Stop the removed member's open sockets first, then notify their tabs.
      removeUserFromConversationRoom(conversationId, targetUserId);
      emitConversationRemoved(targetUserId, conversationId);
      await ConversationController.broadcastDetails(
        conversationId,
        result.participantIds,
      );

      const isSelf = targetUserId === req.user.id;
      if (result.deleted || isSelf) {
        res.json({ removed: true });
        return;
      }

      const conversation = await ConversationService.getConversationById(
        conversationId,
        req.user.id,
      );
      res.json({ conversation });
    } catch (error) {
      respondWithError(res, error, "Error removing group participant");
    }
  }

  static async deleteConversation(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const conversationId = parseConversationId(req.params.conversationId);
      if (conversationId === null) {
        res.status(400).json({ error: "Invalid conversation ID" });
        return;
      }

      const participantIds = await ConversationService.deleteConversation(
        conversationId,
        req.user.id,
      );

      for (const participantId of participantIds) {
        removeUserFromConversationRoom(conversationId, participantId);
        emitConversationRemoved(participantId, conversationId);
      }

      res.json({ deleted: true });
    } catch (error) {
      respondWithError(res, error, "Error deleting conversation");
    }
  }

  private static async broadcastDetails(
    conversationId: number,
    participantIds: number[],
  ): Promise<void> {
    try {
      for (const participantId of participantIds) {
        const payload = await ConversationService.getConversationById(
          conversationId,
          participantId,
        );
        if (payload) emitConversationDetails(participantId, payload);
      }
    } catch (error) {
      console.error("Failed to broadcast conversation details:", error);
    }
  }
}
