import { readdir, readFile } from "fs/promises";
import path from "path";
import type { Database } from "../db";

const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, "../../db/migrations");
const MIGRATION_FILE_PATTERN = /^(\d+)_[a-z0-9_]+\.sql$/;

/**
 * Arbitrary application-wide key for pg_advisory_lock. It serializes migration
 * runs when several backend instances start against the same database.
 */
const MIGRATION_LOCK_ID = 728186431;

export interface Migration {
  version: string;
  sql: string;
}

export interface RunMigrationsOptions {
  migrationsDir?: string;
}

export type MigrationDatabase = Pick<Database, "connect">;

export async function loadMigrations(migrationsDir = DEFAULT_MIGRATIONS_DIR): Promise<Migration[]> {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name);

  const seenPrefixes = new Map<string, string>();
  const migrations: Array<Migration & { order: number }> = [];

  for (const file of files) {
    const match = MIGRATION_FILE_PATTERN.exec(file);
    if (!match) {
      throw new Error(
        `Invalid migration filename "${file}". Expected "<number>_<snake_case>.sql".`,
      );
    }

    const prefix = match[1]!;
    const numericPrefix = Number(prefix);
    const existing = seenPrefixes.get(String(numericPrefix));
    if (existing) {
      throw new Error(
        `Duplicate migration number in "${existing}" and "${file}".`,
      );
    }
    seenPrefixes.set(String(numericPrefix), file);

    const sql = await readFile(path.join(migrationsDir, file), "utf8");
    if (!sql.trim()) {
      throw new Error(`Migration "${file}" is empty.`);
    }

    migrations.push({ version: file, sql, order: numericPrefix });
  }

  migrations.sort((a, b) => a.order - b.order || a.version.localeCompare(b.version));
  return migrations.map(({ version, sql }) => ({ version, sql }));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Apply pending SQL migrations in numeric filename order and return the
 * versions applied during this run. Each migration runs in its own
 * transaction and is recorded in schema_migrations.
 */
export async function runMigrations(
  database: MigrationDatabase,
  options: RunMigrationsOptions = {},
): Promise<string[]> {
  const migrationsDir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
  const migrations = await loadMigrations(migrationsDir);

  const client = await database.connect();
  let locked = false;
  const applied: string[] = [];

  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    locked = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const { rows } = await client.query<{ version: string }>(
      "SELECT version FROM schema_migrations",
    );
    const alreadyApplied = new Set(rows.map((row) => row.version));

    for (const migration of migrations) {
      if (alreadyApplied.has(migration.version)) continue;

      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query(
          "INSERT INTO schema_migrations (version) VALUES ($1)",
          [migration.version],
        );
        await client.query("COMMIT");
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Preserve the original migration error.
        }
        throw new Error(
          `Migration ${migration.version} failed: ${errorMessage(error)}`,
          { cause: error },
        );
      }

      applied.push(migration.version);
    }

    return applied;
  } finally {
    if (locked) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
      } catch {
        // Connection teardown will release the advisory lock as well.
      }
    }
    client.release();
  }
}
