import { Router } from 'express';
import { ConversationController } from '../controllers/conversationController';
import { authenticateToken } from '../middlewares/authMiddleware';

const router: Router = Router();

router.get('/', authenticateToken, ConversationController.getConversations);
router.get('/:conversationId', authenticateToken, ConversationController.getConversationById);
router.post('/', authenticateToken, ConversationController.createConversation);
router.patch('/:conversationId', authenticateToken, ConversationController.renameGroup);
router.post('/:conversationId/participants', authenticateToken, ConversationController.addGroupParticipants);
router.delete('/:conversationId/participants/:userId', authenticateToken, ConversationController.removeGroupParticipant);
router.delete('/:conversationId', authenticateToken, ConversationController.deleteConversation);

export default router;
