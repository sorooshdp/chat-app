import { Router, Request, Response } from "express";
import db from "../db";

const DEFAULT_DB_TIMEOUT_MS = 2000;

function dbTimeoutMs(): number {
  const raw = process.env.HEALTH_DB_TIMEOUT_MS;
  if (!raw) return DEFAULT_DB_TIMEOUT_MS;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_DB_TIMEOUT_MS;
}

async function checkDatabase(timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      db.query("SELECT 1"),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Database check timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
    return true;
  } catch (error) {
    console.error(
      "Health check database query failed:",
      error instanceof Error ? error.message : error,
    );
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * GET /api/health and /api/health/ready — readiness, including PostgreSQL.
 * GET /api/health/live — liveness, only proves the process is running.
 */
export function createHealthRouter(version: string): Router {
  const router = Router();

  const liveness = (_req: Request, res: Response): void => {
    res.json({ status: "ok", version, timestamp: new Date().toISOString() });
  };

  const readiness = async (_req: Request, res: Response): Promise<void> => {
    const databaseOk = await checkDatabase(dbTimeoutMs());
    res.status(databaseOk ? 200 : 503).json({
      status: databaseOk ? "ok" : "error",
      version,
      timestamp: new Date().toISOString(),
      checks: { database: databaseOk ? "ok" : "error" },
    });
  };

  router.get("/", readiness);
  router.get("/live", liveness);
  router.get("/ready", readiness);
  return router;
}
