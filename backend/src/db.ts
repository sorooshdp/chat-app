import path from "path";
import { Pool, PoolClient, QueryResult, QueryResultRow, types } from "pg";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "../.env") });

/**
 * Supabase's table editor creates BIGINT (int8) ids, and node-postgres returns
 * int8 as a string to avoid precision loss. Every id in this app is compared
 * with `===` against a number (socket rooms, typing, read receipts, presence,
 * DM dedupe), so string ids silently disable those features. Chat ids never
 * approach Number.MAX_SAFE_INTEGER, so parse them as numbers and keep the
 * string form only for values that would actually lose precision.
 */
types.setTypeParser(types.builtins.INT8, (value) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : value;
});

const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
  throw new Error(
    [
      "DATABASE_URL environment variable is required.",
      "",
      "Local development: add it to backend/.env (see README).",
      "Render: Service -> Environment -> add DATABASE_URL, then redeploy.",
      "",
      "Example: postgresql://user:password@host:5432/nexus",
      "Add DB_SSL=true when the database requires TLS (most hosted providers do).",
      "The database must be reachable from Render; a local Docker database is not.",
    ].join("\n"),
  );
}

const useSsl =
  process.env.DB_SSL === "true" ||
  DATABASE_URL.includes("sslmode=require");

/**
 * Connection pool size. Hosted poolers (Supabase Supavisor, PgBouncer) reject
 * clients above their configured pool, so keep the default conservative and
 * let deployments raise it with DB_POOL_MAX.
 */
function poolMax(): number {
  const raw = process.env.DB_POOL_MAX;
  if (!raw) return 10;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 10;
}

export const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: useSsl
    ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false" }
    : false,
  max: poolMax(),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on("error", (err) => {
  console.error("Unexpected error on idle PostgreSQL client:", err);
});

export interface Database {
  query<T extends QueryResultRow = any>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
  connect(): Promise<PoolClient>;
  end(): Promise<void>;
}

export const db: Database = {
  query<T extends QueryResultRow = any>(text: string, params?: unknown[]) {
    return pool.query<T>(text, params);
  },
  connect() {
    return pool.connect();
  },
  end() {
    return pool.end();
  },
};

export default db;