import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { loadMigrations, runMigrations, type MigrationDatabase } from "../../db/migrate";

describe("loadMigrations", () => {
  let migrationsDir: string;

  beforeEach(async () => {
    migrationsDir = await mkdtemp(path.join(tmpdir(), "nexus-migrations-unit-"));
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  it("loads SQL migrations in numeric order", async () => {
    await writeFile(path.join(migrationsDir, "010_later.sql"), "SELECT 10;");
    await writeFile(path.join(migrationsDir, "002_second.sql"), "SELECT 2;");
    await writeFile(path.join(migrationsDir, "001_first.sql"), "SELECT 1;");
    await writeFile(path.join(migrationsDir, "README.md"), "not a migration");

    const migrations = await loadMigrations(migrationsDir);

    expect(migrations.map((migration) => migration.version)).toEqual([
      "001_first.sql",
      "002_second.sql",
      "010_later.sql",
    ]);
    expect(migrations[0]?.sql).toBe("SELECT 1;");
  });

  it("rejects invalid migration filenames", async () => {
    await writeFile(path.join(migrationsDir, "init.sql"), "SELECT 1;");

    await expect(loadMigrations(migrationsDir)).rejects.toThrow(
      'Invalid migration filename "init.sql"',
    );
  });

  it("rejects duplicate migration numbers", async () => {
    await writeFile(path.join(migrationsDir, "001_first.sql"), "SELECT 1;");
    await writeFile(path.join(migrationsDir, "1_duplicate.sql"), "SELECT 2;");

    await expect(loadMigrations(migrationsDir)).rejects.toThrow(
      'Duplicate migration number in "001_first.sql" and "1_duplicate.sql"',
    );
  });

  it("rejects empty migrations", async () => {
    await writeFile(path.join(migrationsDir, "001_empty.sql"), "  \n");

    await expect(loadMigrations(migrationsDir)).rejects.toThrow(
      'Migration "001_empty.sql" is empty',
    );
  });

  it("applies only pending migrations in order and records them", async () => {
    await writeFile(path.join(migrationsDir, "001_first.sql"), "SELECT 1;");
    await writeFile(path.join(migrationsDir, "002_second.sql"), "SELECT 2;");

    const calls: string[] = [];
    const client = {
      query: jest.fn(async (text: string) => {
        calls.push(text);
        if (text === "SELECT version FROM schema_migrations") {
          return { rows: [{ version: "001_first.sql" }] };
        }
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    const database = {
      connect: jest.fn(async () => client),
    } as unknown as MigrationDatabase;

    const applied = await runMigrations(database, { migrationsDir });

    expect(applied).toEqual(["002_second.sql"]);
    expect(calls).toContain("SELECT pg_advisory_lock($1)");
    expect(calls).toContain("BEGIN");
    expect(calls).toContain("SELECT 2;");
    expect(calls).not.toContain("SELECT 1;");
    expect(calls).toContain("COMMIT");
    expect(calls).toContain("SELECT pg_advisory_unlock($1)");
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("rolls back and releases the connection when a migration fails", async () => {
    await writeFile(path.join(migrationsDir, "001_broken.sql"), "BROKEN SQL;");

    const calls: string[] = [];
    const client = {
      query: jest.fn(async (text: string) => {
        calls.push(text);
        if (text === "BROKEN SQL;") throw new Error("boom");
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    const database = {
      connect: jest.fn(async () => client),
    } as unknown as MigrationDatabase;

    await expect(runMigrations(database, { migrationsDir })).rejects.toThrow(
      "Migration 001_broken.sql failed: boom",
    );

    expect(calls).toContain("ROLLBACK");
    expect(calls).not.toContain("COMMIT");
    expect(calls).toContain("SELECT pg_advisory_unlock($1)");
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
