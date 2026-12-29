import { Response } from 'express';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import {
  UserService,
  UserServiceError,
  type UpdateProfileInput,
} from '../services/userService';

function respondWithError(res: Response, error: unknown, context: string): void {
  if (error instanceof UserServiceError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  console.error(`${context}:`, error);
  res.status(500).json({ error: 'Internal server error' });
}

export class UserController {
  static async getMe(req: AuthenticatedRequest, res: Response): Promise<void> {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    try {
      const user = await UserService.getProfile(req.user.id);
      res.json({ user });
    } catch (error) {
      respondWithError(res, error, 'Error loading profile');
    }
  }

  static async updateMe(req: AuthenticatedRequest, res: Response): Promise<void> {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }

    const updates: UpdateProfileInput = {};
    for (const key of ['name', 'avatar_url', 'status'] as const) {
      if (Object.prototype.hasOwnProperty.call(body, key)) {
        updates[key] = (body as Record<string, unknown>)[key];
      }
    }

    try {
      const user = await UserService.updateProfile(req.user.id, updates);
      res.json({ user });
    } catch (error) {
      respondWithError(res, error, 'Error updating profile');
    }
  }

  static async changePassword(req: AuthenticatedRequest, res: Response): Promise<void> {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }

    const { currentPassword, newPassword } = body as Record<string, unknown>;
    try {
      await UserService.changePassword(req.user.id, currentPassword, newPassword);
      res.json({ message: 'Password updated' });
    } catch (error) {
      respondWithError(res, error, 'Error changing password');
    }
  }

  static async searchUsers(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      if (!req.user) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      const { q } = req.query;

      if (typeof q !== 'string') {
        res.status(400).json({ error: 'Query parameter "q" is required' });
        return;
      }

      const users = await UserService.searchUsers(q, req.user.id);
      res.json({ users });
    } catch (error) {
      console.error('Error searching users:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
}
