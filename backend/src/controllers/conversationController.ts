import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/authMiddleware";
import { ConversationService } from "../services/conversationService";
import { MessageService } from "../services/messageService";
import { emitNewConversation } from "../socket";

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

      const { participantIds, type, name } = req.body;

      if (!participantIds || !Array.isArray(participantIds)) {
        res.status(400).json({ error: "Invalid participant list" });
        return;
      }

      if (!["dm", "group"].includes(type)) {
        res.status(400).json({ error: "Invalid conversation type" });
        return;
      }

      const conversationId = await ConversationService.createConversation(req.user.id, participantIds, type, name);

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
}
