-- Group chat draft schema update for existing databases (including Supabase).
--
-- How to use in Supabase:
--   1. Open your project -> SQL Editor -> New query.
--   2. Paste this whole file and click Run.
--   3. Check the result panel says "Success".
--   4. Make sure the backend has DATABASE_URL pointing at Supabase and
--      DB_SSL=true (or sslmode=require in the URL), then restart the backend.
--
-- The script is safe to re-run. Columns and backfills only run the first time
-- the columns are missing; indexes use IF NOT EXISTS.

-- 1. Add role and give each existing group its earliest-joined member as owner.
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

-- 2. Add the per-participant read cursor and backfill existing conversations.
--    DMs carry over the old messages.is_read state.
--    Existing groups start caught up at their latest message.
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

-- 3. Indexes used by group ownership and cursor queries.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_group_owner
  ON conversation_participants(conversation_id)
  WHERE role = 'owner';

CREATE INDEX IF NOT EXISTS idx_messages_conv_id
  ON messages(conversation_id, id);
