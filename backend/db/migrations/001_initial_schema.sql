-- Baseline schema for Nexus.
--
-- This migration is intentionally idempotent: fresh databases, databases
-- created from db/init.sql, and older group-chat databases may all reach this
-- point. It mirrors db/init.sql and includes the legacy role/read-cursor
-- upgrades that were previously documented in db/group-chat.sql.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  name TEXT,
  email TEXT NOT NULL UNIQUE,
  pass TEXT NOT NULL,
  avatar_url TEXT,
  last_seen TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('online', 'offline'))
);

CREATE TABLE IF NOT EXISTS conversation (
  id SERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  type TEXT NOT NULL DEFAULT 'dm' CHECK (type IN ('dm', 'group')),
  name TEXT
);

CREATE TABLE IF NOT EXISTS conversation_participants (
  id SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  last_read_message_id INTEGER NOT NULL DEFAULT 0 CHECK (last_read_message_id >= 0),
  UNIQUE (conversation_id, user_id)
);

CREATE TABLE IF NOT EXISTS messages (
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

-- Legacy upgrade: add group ownership and backfill each group's earliest
-- member as owner when the column is missing.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'conversation_participants'
      AND column_name = 'role'
  ) THEN
    ALTER TABLE conversation_participants
      ADD COLUMN role TEXT NOT NULL DEFAULT 'member'
        CHECK (role IN ('owner', 'member'));

    UPDATE conversation_participants cp
    SET role = 'owner'
    FROM (
      SELECT DISTINCT ON (cp2.conversation_id) cp2.id
      FROM conversation_participants cp2
      INNER JOIN conversation c ON c.id = cp2.conversation_id
      WHERE c.type = 'group'
      ORDER BY cp2.conversation_id, cp2.joined_at ASC, cp2.id ASC
    ) earliest
    WHERE cp.id = earliest.id;
  END IF;
END $$;

-- Legacy upgrade: add the per-participant read cursor and backfill existing
-- conversations. DMs carry over messages.is_read; groups start caught up.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'conversation_participants'
      AND column_name = 'last_read_message_id'
  ) THEN
    ALTER TABLE conversation_participants
      ADD COLUMN last_read_message_id INTEGER NOT NULL DEFAULT 0
        CHECK (last_read_message_id >= 0);

    UPDATE conversation_participants cp
    SET last_read_message_id = COALESCE((
      SELECT MAX(m.id)
      FROM messages m
      INNER JOIN conversation c ON c.id = m.conversation_id
      WHERE m.conversation_id = cp.conversation_id
        AND c.type = 'dm'
        AND m.is_read = TRUE
        AND m.sender_id <> cp.user_id
    ), 0);

    UPDATE conversation_participants cp
    SET last_read_message_id = COALESCE((
      SELECT MAX(m.id)
      FROM messages m
      WHERE m.conversation_id = cp.conversation_id
    ), 0)
    WHERE EXISTS (
      SELECT 1
      FROM conversation c
      WHERE c.id = cp.conversation_id
        AND c.type = 'group'
    );
  END IF;
END $$;

-- Indexes
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_search_trgm ON users USING gin (name gin_trgm_ops, email gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_conv_participants_user ON conversation_participants(user_id);
CREATE INDEX IF NOT EXISTS idx_conv_participants_conv ON conversation_participants(conversation_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_group_owner
  ON conversation_participants(conversation_id)
  WHERE role = 'owner';
CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_messages_conv_id ON messages(conversation_id, id);
CREATE INDEX IF NOT EXISTS idx_messages_reply_to ON messages(reply_to_id) WHERE reply_to_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages(conversation_id, sender_id)
  WHERE is_read = FALSE AND is_deleted = FALSE;
