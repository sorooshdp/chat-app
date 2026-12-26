import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import conversationRoutes from '../../routes/conversations';
import { ConversationService, ConversationServiceError } from '../../services/conversationService';
import { emitConversationRemoved, removeUserFromConversationRoom } from '../../socket';

jest.mock('../../db', () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));
jest.mock('../../socket');

const app = express();
app.use(express.json());
app.use('/api/conversations', conversationRoutes);

const JWT_SECRET = process.env.JWT_SECRET!;
const USER = { id: 10, email: 'ada@example.com' };
const authHeader = `Bearer ${jwt.sign(USER, JWT_SECRET, { expiresIn: '1h' })}`;

describe('DELETE /api/conversations/:conversationId', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('requires a token', async () => {
    const response = await request(app).delete('/api/conversations/5');

    expect(response.status).toBe(401);
  });

  it('rejects an invalid conversation id', async () => {
    const deleteSpy = jest.spyOn(ConversationService, 'deleteConversation');

    const response = await request(app)
      .delete('/api/conversations/not-a-number')
      .set('Authorization', authHeader);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Invalid conversation ID' });
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it('deletes the conversation and notifies every participant', async () => {
    const deleteSpy = jest
      .spyOn(ConversationService, 'deleteConversation')
      .mockResolvedValue([10, 11]);

    const response = await request(app)
      .delete('/api/conversations/5')
      .set('Authorization', authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ deleted: true });
    expect(deleteSpy).toHaveBeenCalledWith(5, USER.id);
    for (const participantId of [10, 11]) {
      expect(removeUserFromConversationRoom).toHaveBeenCalledWith(5, participantId);
      expect(emitConversationRemoved).toHaveBeenCalledWith(participantId, 5);
    }
  });

  it('maps service authorization errors to their status', async () => {
    jest
      .spyOn(ConversationService, 'deleteConversation')
      .mockRejectedValue(
        new ConversationServiceError('Only the group owner can delete the group', 403),
      );

    const response = await request(app)
      .delete('/api/conversations/5')
      .set('Authorization', authHeader);

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: 'Only the group owner can delete the group' });
    expect(emitConversationRemoved).not.toHaveBeenCalled();
  });
});
