import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { Pool } from "pg";
import { runMigrations, type MigrationDatabase } from "../../db/migrate";

const MIGRATIONS_TEST_DATABASE_URL = process.env.MIGRATIONS_TEST_DATABASE_URL;
const describeWithPostgres = MIGRATIONS_TEST_DATABASE_URL ? describe : describe.skip;

jest.setTimeout(30_000);

describeWithPostgres("database migrations integration", () => {
  let pool: Pool;
  let migrationDatabase: MigrationDatabase;

  beforeAll(() => {
    pool = new Pool({ connectionString: MIGRATIONS_TEST_DATABASE_URL });
    migrationDatabase = { connect: () => pool.connect() };
  });

  afterAll(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    const client = await pool.connect();
    try {
      await client.query("DROP SCHEMA IF EXISTS public CASCADE");
      await client.query("CREATE SCHEMA public");
    } finally {
      client.release();
    }
  });

  it("applies the baseline to a fresh database and is idempotent", async () => {
    const applied = await runMigrations(migrationDatabase);

    expect(applied).toContain("001_initial_schema.sql");

    const tables = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    expect(tables.rows.map((row) => row.table_name)).toEqual(
      expect.arrayContaining([
        "users",
        "conversation",
        "conversation_participants",
        "messages",
        "schema_migrations",
      ]),
    );

    const recorded = await pool.query<{ version: string }>(
      "SELECT version FROM schema_migrations ORDER BY version",
    );
    expect(recorded.rows.map((row) => row.version)).toEqual(applied);

    const secondRun = await runMigrations(migrationDatabase);
    expect(secondRun).toEqual([]);
  });

  it("upgrades a database initialized from init.sql without losing data", async () => {
    const initSql = await readFile(
      path.resolve(__dirname, "../../../db/init.sql"),
      "utf8",
    );
    await pool.query(initSql);

    const userResult = await pool.query<{ id: number }>(
      `INSERT INTO users (email, name, pass)
       VALUES ('existing@example.com', 'Existing User', 'hash')
       RETURNING id`,
    );
    const userId = userResult.rows[0]!.id;
    const conversationResult = await pool.query<{ id: number }>(
      `INSERT INTO conversation (type, name)
       VALUES ('dm', NULL)
       RETURNING id`,
    );
    const conversationId = conversationResult.rows[0]!.id;
    await pool.query(
      `INSERT INTO conversation_participants (conversation_id, user_id)
       VALUES ($1, $2)`,
      [conversationId, userId],
    );
    await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content)
       VALUES ($1, $2, 'keep me')`,
      [conversationId, userId],
    );

    const applied = await runMigrations(migrationDatabase);
    expect(applied).toContain("001_initial_schema.sql");
    expect(applied).toContain("002_profile_status.sql");

    const messages = await pool.query<{ content: string }>(
      "SELECT content FROM messages WHERE conversation_id = $1",
      [conversationId],
    );
    expect(messages.rows).toEqual([{ content: "keep me" }]);

    // The legacy presence value is cleared and arbitrary profile statuses are
    // accepted after 002_profile_status.sql.
    const migratedUser = await pool.query<{ status: string | null }>(
      "SELECT status FROM users WHERE id = $1",
      [userId],
    );
    expect(migratedUser.rows[0]?.status).toBeNull();
    await pool.query("UPDATE users SET status = 'In a meeting' WHERE id = $1", [userId]);

    const secondRun = await runMigrations(migrationDatabase);
    expect(secondRun).toEqual([]);
  });

  it("adds legacy group ownership and read cursors during the baseline", async () => {
    await pool.query(`
      CREATE TABLE users (
        id SERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        name TEXT,
        email TEXT NOT NULL UNIQUE,
        pass TEXT NOT NULL,
        avatar_url TEXT,
        last_seen TIMESTAMPTZ,
        status TEXT NOT NULL DEFAULT 'offline'
      );
      CREATE TABLE conversation (
        id SERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        type TEXT NOT NULL DEFAULT 'dm',
        name TEXT
      );
      CREATE TABLE conversation_participants (
        id SERIAL PRIMARY KEY,
        conversation_id INTEGER NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (conversation_id, user_id)
      );
      CREATE TABLE messages (
        id SERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        conversation_id INTEGER NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
        content TEXT,
        is_read BOOLEAN NOT NULL DEFAULT FALSE,
        is_edited BOOLEAN NOT NULL DEFAULT FALSE,
        is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
        reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL
      );
    `);

    const owner = await pool.query<{ id: number }>(
      `INSERT INTO users (email, name, pass)
       VALUES ('owner@example.com', 'Owner', 'hash') RETURNING id`,
    );
    const member = await pool.query<{ id: number }>(
      `INSERT INTO users (email, name, pass)
       VALUES ('member@example.com', 'Member', 'hash') RETURNING id`,
    );
    const group = await pool.query<{ id: number }>(
      `INSERT INTO conversation (type, name)
       VALUES ('group', 'Legacy Group') RETURNING id`,
    );
    await pool.query(
      `INSERT INTO conversation_participants (conversation_id, user_id, joined_at)
       VALUES ($1, $2, NOW() - INTERVAL '1 day'), ($1, $3, NOW())`,
      [group.rows[0]!.id, owner.rows[0]!.id, member.rows[0]!.id],
    );
    const message = await pool.query<{ id: number }>(
      `INSERT INTO messages (conversation_id, sender_id, content)
       VALUES ($1, $2, 'hello') RETURNING id`,
      [group.rows[0]!.id, owner.rows[0]!.id],
    );

    await runMigrations(migrationDatabase);

    const columns = await pool.query<{ column_name: string }>(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'conversation_participants'
         AND column_name IN ('role', 'last_read_message_id')`,
    );
    expect(columns.rows.map((row) => row.column_name).sort()).toEqual([
      "last_read_message_id",
      "role",
    ]);

    const participants = await pool.query<{
      user_id: number;
      role: string;
      last_read_message_id: number;
    }>(
      `SELECT user_id, role, last_read_message_id
       FROM conversation_participants
       WHERE conversation_id = $1
       ORDER BY joined_at`,
      [group.rows[0]!.id],
    );
    expect(participants.rows).toEqual([
      {
        user_id: owner.rows[0]!.id,
        role: "owner",
        last_read_message_id: message.rows[0]!.id,
      },
      {
        user_id: member.rows[0]!.id,
        role: "member",
        last_read_message_id: message.rows[0]!.id,
      },
    ]);
  });

  it("rolls back a failed migration and does not record it", async () => {
    const migrationsDir = await mkdtemp(path.join(tmpdir(), "nexus-migrations-"));
    try {
      await writeFile(
        path.join(migrationsDir, "001_create.sql"),
        "CREATE TABLE migration_rollback_test (id INTEGER PRIMARY KEY);",
      );
      await writeFile(
        path.join(migrationsDir, "002_broken.sql"),
        `CREATE TABLE should_not_exist (id INTEGER PRIMARY KEY);
         SELECT * FROM table_that_does_not_exist;`,
      );

      await expect(
        runMigrations(migrationDatabase, { migrationsDir }),
      ).rejects.toThrow("Migration 002_broken.sql failed");

      const firstTable = await pool.query<{ name: string | null }>(
        "SELECT to_regclass('public.migration_rollback_test') AS name",
      );
      expect(firstTable.rows[0]?.name).toBe("migration_rollback_test");

      const rolledBackTable = await pool.query<{ name: string | null }>(
        "SELECT to_regclass('public.should_not_exist') AS name",
      );
      expect(rolledBackTable.rows[0]?.name).toBeNull();

      const recorded = await pool.query<{ version: string }>(
        "SELECT version FROM schema_migrations ORDER BY version",
      );
      expect(recorded.rows.map((row) => row.version)).toEqual(["001_create.sql"]);
    } finally {
      await rm(migrationsDir, { recursive: true, force: true });
    }
  });
});
