import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { UserController } from '../controllers/userController';
import { authenticateToken } from '../middlewares/authMiddleware';

function limitFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// Changing a password verifies the current one, so limit attempts similarly
// to login. Tests raise the ceiling through PASSWORD_CHANGE_RATE_LIMIT_MAX.
const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: limitFromEnv('PASSWORD_CHANGE_RATE_LIMIT_MAX', 5),
  message: { error: 'Too many password change attempts. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const router: Router = Router();

router.get('/me', authenticateToken, UserController.getMe);
router.patch('/me', authenticateToken, UserController.updateMe);
router.put('/me/password', authenticateToken, passwordChangeLimiter, UserController.changePassword);
router.get('/search', authenticateToken, UserController.searchUsers);

export default router;
