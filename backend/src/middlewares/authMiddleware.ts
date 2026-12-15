import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { toPositiveInt } from '../utils/ids';

// Validate JWT_SECRET at module load time - fail fast if not configured
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is required');
  }
  return secret;
}

const JWT_SECRET = getJwtSecret();

export interface AuthenticatedRequest extends Request {
  user?: { id: number; email: string };
}

export function authenticateToken(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers['authorization'];
  const token = authHeader?.split(' ')[1];

  if (!token) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as {
      id?: unknown;
      email?: unknown;
    };
    // Tokens issued while the database used int8 ids carry the id as a string.
    const id = toPositiveInt(decoded.id);
    if (id === null || typeof decoded.email !== 'string') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    req.user = { id, email: decoded.email };
    next();
  } catch (error) {
    res.status(403).json({ error: 'Forbidden' });
  }
}
