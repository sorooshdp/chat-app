-- Profile status is user-authored (for example "In a meeting"), while live
-- presence is tracked in memory by Socket.IO and persisted as last_seen.
-- Replace the old online/offline-only status constraint and clear legacy
-- presence values so they do not show up as profile statuses.

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;

ALTER TABLE users ALTER COLUMN status DROP NOT NULL;
ALTER TABLE users ALTER COLUMN status DROP DEFAULT;

UPDATE users SET status = NULL WHERE status IN ('online', 'offline');

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_length_check;
ALTER TABLE users ADD CONSTRAINT users_status_length_check
  CHECK (status IS NULL OR char_length(status) <= 80);
