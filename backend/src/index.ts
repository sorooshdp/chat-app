import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { readFileSync } from 'fs';
import { createServer } from 'http';
import path from 'path';
import authRouter from './routes/auth';
import conversationRouter from './routes/conversations';
import { createHealthRouter } from './routes/health';
import userRoutes from './routes/user';
import messageRoutes from './routes/message';
import { initializeSocket } from './socket';
import db from "./db"
import { runMigrations } from './db/migrate';

dotenv.config();

const app = express();
const httpServer = createServer(app);

function getAppVersion(): string {
  try {
    const packageJsonPath = path.resolve(__dirname, '../package.json');
    const parsed = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as { version?: string };
    return parsed.version ?? 'unknown';
  } catch {
    return process.env.npm_package_version ?? 'unknown';
  }
}

const APP_VERSION = getAppVersion();

initializeSocket(httpServer);

const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000,http://localhost:3001')
  .split(',')
  .map(origin => origin.trim());

app.set('trust proxy', 1);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));
app.use(express.json());
app.use('/api/health', createHealthRouter(APP_VERSION));

app.use('/api/auth', authRouter);
app.use('/api/conversations', conversationRouter);
app.use('/api/users', userRoutes);
app.use('/api/messages', messageRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((
  err: any,
  _req: express.Request,
  res: express.Response,
  _next: express.NextFunction,
) => {
  if (err?.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'Origin not allowed' });
  }

  console.error('Unhandled error:', err);

  const isProd = process.env.NODE_ENV === 'production';
  res.status(err?.status || 500).json({
    error: isProd ? 'Internal server error' : (err?.message ?? 'Internal server error'),
  });
});

const PORT = process.env.PORT || 3000;

async function start(): Promise<void> {
  try {
    const applied = await runMigrations(db);
    if (applied.length > 0) {
      console.log(`Applied database migrations: ${applied.join(', ')}`);
    }
    // Clear stale online statuses left behind if a previous process crashed
    await db.query(`UPDATE users SET status = 'offline' WHERE status = 'online'`);
  } catch (err) {
    console.error('Database startup failed:', err);
    await db.end().catch(() => undefined);
    process.exit(1);
  }

  httpServer.listen(PORT, () => {
    console.log(`Backend running on port ${PORT}`);
  });
}

const shutdown = (): void => {
  httpServer.close(async () => {
    await db.end();
    process.exit(0);
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

void start();
