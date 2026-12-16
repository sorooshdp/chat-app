# Group Chat Draft Plan

> Working draft for Nexus group chat. Scope is intentionally small: reuse
> `conversation`, `conversation_participants`, and `messages`; no Redis, no
> per-message read rows, no extra tables.

## Scope

Included:

- Create a group with a name and at least 2 other users
- Group messages, replies, edit, delete (reusing DM message code)
- Per-member unread counts and read state (read cursor)
- Owner/member roles
- Owner: rename, add members, remove members, delete group
- Any member: leave group
- Group info panel with member list, roles, and management actions
- Real-time group creation, rename, add/remove/leave/delete, read receipts
- Unread divider at the oldest unread message

Deliberately excluded from this draft:

- Group avatars/uploads, invite links
- `@mentions`, reactions, threads, system messages
- Multiple admins
- Group discovery/search
- Migration runner (manual SQL only; see below)

## Data model

Reuse existing tables. Add two columns to `conversation_participants`:

```sql
ALTER TABLE conversation_participants
  ADD COLUMN role TEXT NOT NULL DEFAULT 'member'
    CHECK (role IN ('owner', 'member')),
  ADD COLUMN last_read_message_id INTEGER NOT NULL DEFAULT 0
    CHECK (last_read_message_id >= 0);
```

Indexes:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_group_owner
  ON conversation_participants(conversation_id)
  WHERE role = 'owner';

CREATE INDEX IF NOT EXISTS idx_messages_conv_id
  ON messages(conversation_id, id);
```

Rules:

- Group creator is `owner`; everyone else is `member`. DM participants stay `member`.
- `last_read_message_id` is a cursor: a participant has read every message in
  that conversation with `id <= last_read_message_id`.
- `messages.id` is a monotonic `SERIAL`, so id comparison is safe and cheap.
- `messages.is_read` stays in the database but is ignored by all new code.
  It can be dropped in a later cleanup.

Derived values:

```text
Unread count for viewer =
  COUNT(messages
        WHERE conversation_id = X
          AND id > viewer.last_read_message_id
          AND sender_id <> viewer
          AND is_deleted = FALSE)

Own message read by everyone (double check) =
  other participants is non-empty AND
  message.id <= MIN(other participants' last_read_message_id)
```

- New group members get `last_read_message_id = MAX(message id in conversation)`
  so they see history without inheriting old unread counts.
- Mark-read clamps `upToMessageId` to the conversation max and uses
  `GREATEST(last_read_message_id, requested)` so cursors never move backwards.
- A read receipt is emitted only when the cursor actually advances.

## Backend API

### Conversation payload

`ConversationWithDetails` keeps `participants` excluding the viewer, and adds:

- `participants[].role` (`owner` | `member`)
- `participants[].last_read_message_id`
- `viewer`: `{ user, role, last_read_message_id }` for the current user
- `unread_count` computed from the viewer's cursor

`participants` are ordered by `joined_at`, then id.

### Routes

Existing:

- `GET /api/conversations`
- `GET /api/conversations/:conversationId`
- `POST /api/conversations`

`POST /api/conversations` group body:

```json
{ "type": "group", "name": "Weekend Plans", "participantIds": [2, 3, 4] }
```

Validation:

- Name required, trimmed, 1–80 chars
- At least 2 other users
- Max 50 total members including owner
- Deduplicate ids, ignore invalid ids, reject creator id in `participantIds`
- Verify all users exist
- Creator inserted as `owner`, others as `member`; cursors start at 0

New routes:

| Method | Route | Permission | Purpose |
|---|---|---|---|
| `PATCH` | `/api/conversations/:id` | Owner | Rename group (`{ name }`) |
| `POST` | `/api/conversations/:id/participants` | Owner | Add members (`{ participantIds }`) |
| `DELETE` | `/api/conversations/:id/participants/:userId` | Self or owner | Leave or remove member |
| `DELETE` | `/api/conversations/:id` | Owner | Delete group (hard delete) |

Status codes: `400` invalid input, `403` not allowed, `404` missing/not a
member, `409` already a member/group full.

Member rules:

- Owner-only rename/add/remove/delete. Members can leave.
- Owner leaving promotes the earliest-joined remaining member.
- Last member leaving deletes the group.
- Adding a member starts their cursor at the current max message id.
- Every write runs in a transaction and locks the conversation row `FOR UPDATE`.

## Real-time events

Existing rooms: `conversation:<id>` (messages/typing), `user:<id>` (personal events).

New events:

- `conversation:details`: full conversation from each viewer's perspective after
  rename/add/remove/leave/owner promotion.
- `conversation:removed`: `{ conversationId }` sent to a removed member, a
  member who left, or all members on group delete. The server also forces the
  affected user's sockets out of `conversation:<id>`.
- Newly added members receive `conversation:new`.

Read receipts:

- `conversation:markRead` updates only the reader's cursor.
- `messages:read` payload keeps `{ conversationId, readBy, upToMessageId }`.
- Emitted to every participant's personal room, including the reader's other tabs.

## Frontend behavior

- Types: participant role/cursor, `viewer`, remove `Message.is_read` usage.
- `DashboardClient`: owns read-receipt and membership socket handling,
  updates cursors, upserts `conversation:details`, removes
  `conversation:removed` and closes the active chat if needed.
- `ChatWindow`:
  - marks read based on `viewer.last_read_message_id`
  - opens at `firstUnreadMessageId(messages, userId, viewerCursor)`
  - shows a `New messages` divider before the oldest unread message (kept for
    the session; recomputed on next open)
  - derives double-check read ticks from other participants' cursors
  - group header with `N members · M online` and info button
- `ConversationList`:
  - "New group" action in the New tab opens `CreateGroupDialog`
  - search users, multi-select, chips, name validation, min 2 users, max 50
- `ConversationItem`:
  - group icon instead of a single avatar, no single-online dot
  - group preview prefixed with sender (`You: ...` / `Alice: ...`)
- `ChatHeader`: group member/online subtitle and info button.
- `GroupInfoPanel` (modal):
  - rename (owner)
  - member list with owner badge and `You`
  - add members via search (owner)
  - remove member (owner)
  - leave group (all)
  - delete group with confirmation (owner)

## Edge cases

- Owner leaves: promote earliest-joined remaining member; delete if none remain.
- Member removed: socket leaves room immediately; UI closes chat via
  `conversation:removed`.
- New member sees history, old messages are not unread.
- Member removed/leaves: excluded from remaining members' read-by-all calculation.
- Group can shrink to 1 member; owner can add more.
- Solo group own messages show a single check until someone else is a member.
- Deleted messages are ignored for unread and first-unread selection.
- Stale read receipt is clamped and never moves the cursor backwards.

## Draft file map

- `backend/db/init.sql`: fresh-database schema (role, cursor, indexes)
- `backend/db/group-chat.sql`: manual SQL for Supabase/existing databases
- `backend/src/types/database.ts`: conversation participant/viewer types
- `backend/src/services/conversationService.ts`: query, group validation,
  rename/add/remove/leave/delete, owner promotion
- `backend/src/controllers/conversationController.ts`: routes handlers,
  broadcasts, status codes
- `backend/src/routes/conversations.ts`: new routes
- `backend/src/services/messageService.ts`: stop reading/writing `is_read`
- `backend/src/socket/index.ts`: cursor updates, receipt recipients, details/
  removed emitters, forced room removal
- `frontend/src/lib/types/api.ts`, `database.ts`: payload types
- `frontend/src/lib/utils/api.ts`: group API helpers
- `frontend/src/lib/utils/conversation.ts`: shared read cursor helper
- `frontend/src/lib/utils/scroll.ts`: cursor-based first unread
- `frontend/src/lib/socket.ts`: details/removed subscriptions
- `frontend/src/components/common/dashboard-client.tsx`: state/events
- `frontend/src/components/common/chat-window.tsx`: cursor read marking,
  divider, ticks, group header/info
- `frontend/src/components/common/conversation-list.tsx`,
  `conversation-item.tsx`: group creation/rendering
- `frontend/src/components/chat/chat-header.tsx`: group subtitle/info button
- `frontend/src/components/chat/group-info-panel.tsx`: group management modal
- `frontend/src/components/common/create-group-dialog.tsx`: group creation modal
- Tests updated for cursor model + new group/helper coverage

## Supabase / existing database SQL

Apply `backend/db/group-chat.sql` in the Supabase Dashboard:

1. Open the project → **SQL Editor** → **New query**.
2. Paste the contents of `backend/db/group-chat.sql`.
3. Click **Run** and check the result is success.
4. Reload the API server so pooled connections pick up schema (not strictly
   required, but avoids stale prepared state).
5. Ensure backend env has `DATABASE_URL` pointing at Supabase and
   `DB_SSL=true` (or `sslmode=require` in the URL); Supabase normally needs TLS.
6. Verify with:
   ```sql
   SELECT column_name FROM information_schema.columns
   WHERE table_name = 'conversation_participants'
     AND column_name IN ('role', 'last_read_message_id');
   ```

The script is safe to re-run: it adds missing columns/indexes idempotently and
only backfills once when the columns are first created.

Backfill rules in `group-chat.sql`:

- Existing DMs: cursor derived from `messages.is_read` (latest read message
  from the other user).
- Existing groups: cursor set to the conversation's latest message id (avoids
  a huge false unread backlog), earliest-joined member promoted to owner.
- Fresh installs use `backend/db/init.sql`, which already includes the columns.

## Validation plan

- Backend: `pnpm run typecheck`, `pnpm test -- --runInBand`, `pnpm run build`
- Frontend: `pnpm run typecheck`, `pnpm run lint`, `pnpm exec vitest run`,
  `pnpm run build`
- No local Docker/PostgreSQL: live SQL and multi-user flows cannot be executed
  here; verified by unit tests plus builds.

## Test coverage to add/update

- Backend:
  - group creation validation (name, min participants, max members, duplicates,
    creator ignored/invalid ids, creator is owner)
  - owner-only rename/add/remove/delete; member leaves; owner promotion;
    last member leave deletes group; add sets cursor to latest message
  - message queries stop exposing `is_read`
- Frontend:
  - `firstUnreadMessageId` uses cursor and ignores deleted/own/local
  - shared read cursor/min cursor helper for ticks
  - group display name, group preview sender prefix, group item rendering
  - create-group dialog validation
  - read-receipt dashboard handling / socket event subscriptions
  - update existing message/socket tests after removing `is_read`
