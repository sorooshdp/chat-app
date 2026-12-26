import db, { Database } from "../db";
import type {
  ConversationParticipant,
  ConversationWithDetails,
  Message,
  ParticipantRole,
} from "../types/database";
import { toPositiveInt } from "../utils/ids";

export const GROUP_NAME_MAX_LENGTH = 80;
export const GROUP_MIN_OTHER_PARTICIPANTS = 2;
export const GROUP_MAX_MEMBERS = 50;

/** Error with an HTTP status so controllers can map failures consistently. */
export class ConversationServiceError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ConversationServiceError";
  }
}

interface QueryRunner {
  query: Database["query"];
}

interface RawConversationRow {
  id: number;
  created_at: string | Date;
  type: string | null;
  name: string | null;
  participants: ConversationParticipant[] | null;
  viewer: ConversationParticipant | null;
  last_message: Pick<Message, "content" | "created_at" | "sender_id"> | null;
  unread_count: number;
}

export interface AddGroupParticipantsResult {
  addedUserIds: number[];
  participantIds: number[];
}

export interface RemoveGroupParticipantResult {
  deleted: boolean;
  /** Members left in the group; empty when the group was deleted. */
  participantIds: number[];
}

const CONVERSATION_DETAILS_QUERY = `
  SELECT
    c.id,
    c.created_at,
    c.type,
    c.name,
    COALESCE(p.participants, '[]'::json) AS participants,
    json_build_object(
      'user', json_build_object(
        'id', my_u.id,
        'name', my_u.name,
        'avatar_url', my_u.avatar_url,
        'status', my_u.status,
        'last_seen', my_u.last_seen
      ),
      'role', my_cp.role,
      'last_read_message_id', my_cp.last_read_message_id
    ) AS viewer,
    lm.last_message,
    COALESCE(uc.unread_count, 0)::int AS unread_count
  FROM conversation c
  INNER JOIN conversation_participants my_cp
    ON my_cp.conversation_id = c.id AND my_cp.user_id = $1
  INNER JOIN users my_u ON my_u.id = my_cp.user_id
  LEFT JOIN LATERAL (
    SELECT json_agg(
      json_build_object(
        'user', json_build_object(
          'id', u.id,
          'name', u.name,
          'avatar_url', u.avatar_url,
          'status', u.status,
          'last_seen', u.last_seen
        ),
        'role', cp.role,
        'last_read_message_id', cp.last_read_message_id
      ) ORDER BY cp.joined_at ASC, cp.id ASC
    ) AS participants
    FROM conversation_participants cp
    INNER JOIN users u ON u.id = cp.user_id
    WHERE cp.conversation_id = c.id AND cp.user_id <> $1
  ) p ON TRUE
  LEFT JOIN LATERAL (
    SELECT json_build_object(
      'content', m.content,
      'created_at', m.created_at,
      'sender_id', m.sender_id
    ) AS last_message
    FROM messages m
    WHERE m.conversation_id = c.id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) lm ON TRUE
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS unread_count
    FROM messages m
    WHERE m.conversation_id = c.id
      AND m.id > my_cp.last_read_message_id
      AND m.is_deleted = FALSE
      AND m.sender_id <> $1
  ) uc ON TRUE
`;

export class ConversationService {
  static async getUserConversations(userId: number): Promise<ConversationWithDetails[]> {
    try {
      const { rows } = await db.query<RawConversationRow>(
        `${CONVERSATION_DETAILS_QUERY}
         ORDER BY COALESCE(
           (lm.last_message->>'created_at')::timestamptz,
           c.created_at
         ) DESC`,
        [userId],
      );

      return rows.map((row) => this.formatConversation(row));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      throw new Error(`Database error: ${message}`);
    }
  }

  static async createConversation(
    creatorId: unknown,
    participantIds: unknown[],
    type: "dm" | "group",
    name?: string,
  ): Promise<number> {
    const creator = toPositiveInt(creatorId);
    if (creator === null) {
      throw new ConversationServiceError("Invalid creator id", 400);
    }

    // Participant ids may arrive from JSON (client) or a bigint column, where
    // they are numeric strings; normalize before comparing with `===`.
    const uniqueOtherIds = Array.from(
      new Set(
        participantIds
          .map((id) => toPositiveInt(id))
          .filter((id): id is number => id !== null && id !== creator),
      ),
    );

    if (type === "dm" && uniqueOtherIds.length !== 1) {
      throw new ConversationServiceError(
        "DM conversations must have exactly one other participant",
        400,
      );
    }

    let groupName: string | null = null;
    if (type === "group") {
      groupName = this.assertGroupName(name);
      if (uniqueOtherIds.length < GROUP_MIN_OTHER_PARTICIPANTS) {
        throw new ConversationServiceError(
          `Group conversations require at least ${GROUP_MIN_OTHER_PARTICIPANTS} other participants`,
          400,
        );
      }
      if (uniqueOtherIds.length + 1 > GROUP_MAX_MEMBERS) {
        throw new ConversationServiceError(
          `Group conversations can have at most ${GROUP_MAX_MEMBERS} members`,
          400,
        );
      }
    }

    const allParticipants = [creator, ...uniqueOtherIds];
    const client = await db.connect();

    try {
      await client.query("BEGIN");

      if (type === "dm") {
        const otherUserId = uniqueOtherIds[0]!;

        // Two "start a DM" requests for the same pair can arrive together
        // (double click, two tabs, both users opening the chat). Without
        // serialization both would miss the existing conversation and insert
        // a duplicate. The advisory lock is released when the transaction
        // ends, so the second request waits and then sees the first one's row.
        await client.query(
          `SELECT pg_advisory_xact_lock(
             (LEAST($1::bigint, $2::bigint) << 32) | GREATEST($1::bigint, $2::bigint)
           )`,
          [creator, otherUserId],
        );

        const existingDM = await this.findExistingDM(creator, otherUserId, client);
        if (existingDM) {
          await client.query("COMMIT");
          return existingDM;
        }
      }

      if (type === "group") {
        const { rows: userRows } = await client.query<{ id: number }>(
          `SELECT id FROM users WHERE id = ANY($1::int[])`,
          [allParticipants],
        );
        if (userRows.length !== allParticipants.length) {
          throw new ConversationServiceError("One or more participants do not exist", 400);
        }
      }

      const { rows: convRows } = await client.query<{ id: number }>(
        `INSERT INTO conversation (type, name)
         VALUES ($1, $2)
         RETURNING id`,
        [type, type === "group" ? groupName : (name ?? null)],
      );

      const conversationId = convRows[0]?.id;
      if (!conversationId) {
        throw new Error("Failed to create conversation");
      }

      if (type === "group") {
        await client.query(
          `INSERT INTO conversation_participants (conversation_id, user_id, role)
           SELECT $1, t.user_id,
                  CASE WHEN t.user_id = $3 THEN 'owner' ELSE 'member' END
           FROM UNNEST($2::int[]) AS t(user_id)`,
          [conversationId, allParticipants, creator],
        );
      } else {
        await client.query(
          `INSERT INTO conversation_participants (conversation_id, user_id)
           SELECT $1, UNNEST($2::int[])`,
          [conversationId, allParticipants],
        );
      }

      await client.query("COMMIT");
      return conversationId;
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof ConversationServiceError) throw error;
      const message = error instanceof Error ? error.message : "Unknown error";
      throw new Error(`Failed to create conversation: ${message}`);
    } finally {
      client.release();
    }
  }

  private static async findExistingDM(
    user1: number,
    user2: number,
    runner: QueryRunner = db,
  ): Promise<number | null> {
    const { rows } = await runner.query<{ conversation_id: number }>(
      `SELECT cp.conversation_id
       FROM conversation_participants cp
       INNER JOIN conversation c ON c.id = cp.conversation_id
       WHERE c.type = 'dm'
         AND cp.user_id IN ($1, $2)
       GROUP BY cp.conversation_id
       HAVING COUNT(DISTINCT cp.user_id) = 2
       ORDER BY (
         SELECT MAX(m.created_at)
         FROM messages m
         WHERE m.conversation_id = cp.conversation_id
       ) DESC NULLS LAST,
       cp.conversation_id ASC
       LIMIT 1`,
      [user1, user2],
    );

    return rows[0]?.conversation_id ?? null;
  }

  static async getConversationById(
    conversationId: number,
    userId: number,
  ): Promise<ConversationWithDetails | null> {
    // Database errors propagate so the controller can answer 500; only a
    // missing row (or a conversation the user is not part of) is a 404.
    const { rows } = await db.query<RawConversationRow>(
      `${CONVERSATION_DETAILS_QUERY}
       WHERE c.id = $2
       LIMIT 1`,
      [userId, conversationId],
    );

    const row = rows[0];
    return row ? this.formatConversation(row) : null;
  }

  static async renameGroup(
    conversationId: number,
    actorId: number,
    name: unknown,
  ): Promise<void> {
    const groupName = this.assertGroupName(name);
    const client = await db.connect();

    try {
      await client.query("BEGIN");
      const actor = await this.lockGroupForActor(client, conversationId, actorId);
      if (actor.role !== "owner") {
        throw new ConversationServiceError("Only the group owner can rename the group", 403);
      }

      await client.query(`UPDATE conversation SET name = $1 WHERE id = $2`, [
        groupName,
        conversationId,
      ]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof ConversationServiceError) throw error;
      const message = error instanceof Error ? error.message : "Unknown error";
      throw new Error(`Failed to rename group: ${message}`);
    } finally {
      client.release();
    }
  }

  static async addGroupParticipants(
    conversationId: number,
    actorId: number,
    rawParticipantIds: unknown[],
  ): Promise<AddGroupParticipantsResult> {
    const requestedIds = Array.from(
      new Set(
        rawParticipantIds
          .map((id) => toPositiveInt(id))
          .filter((id): id is number => id !== null && id !== actorId),
      ),
    );
    if (requestedIds.length === 0) {
      throw new ConversationServiceError("Select at least one user to add", 400);
    }

    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const actor = await this.lockGroupForActor(client, conversationId, actorId);
      if (actor.role !== "owner") {
        throw new ConversationServiceError("Only the group owner can add members", 403);
      }

      const { rows: existingRows } = await client.query<{ user_id: number }>(
        `SELECT user_id FROM conversation_participants WHERE conversation_id = $1`,
        [conversationId],
      );
      const existingIds = new Set(existingRows.map((row) => Number(row.user_id)));
      const newIds = requestedIds.filter((id) => !existingIds.has(id));
      if (newIds.length === 0) {
        throw new ConversationServiceError("User is already a member", 409);
      }
      if (existingIds.size + newIds.length > GROUP_MAX_MEMBERS) {
        throw new ConversationServiceError(
          `Group is full (max ${GROUP_MAX_MEMBERS} members)`,
          409,
        );
      }

      const { rows: userRows } = await client.query<{ id: number }>(
        `SELECT id FROM users WHERE id = ANY($1::int[])`,
        [newIds],
      );
      if (userRows.length !== newIds.length) {
        throw new ConversationServiceError("One or more users do not exist", 400);
      }

      // New members see history without inheriting the old unread backlog.
      const { rows: maxRows } = await client.query<{ max_id: number | string | null }>(
        `SELECT MAX(id) AS max_id FROM messages WHERE conversation_id = $1`,
        [conversationId],
      );
      const cursor = toPositiveInt(maxRows[0]?.max_id ?? null) ?? 0;

      await client.query(
        `INSERT INTO conversation_participants (conversation_id, user_id, role, last_read_message_id)
         SELECT $1, t.user_id, 'member', $3
         FROM UNNEST($2::int[]) AS t(user_id)`,
        [conversationId, newIds, cursor],
      );

      await client.query("COMMIT");
      return {
        addedUserIds: newIds,
        participantIds: [...Array.from(existingIds), ...newIds],
      };
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof ConversationServiceError) throw error;
      const message = error instanceof Error ? error.message : "Unknown error";
      throw new Error(`Failed to add group participants: ${message}`);
    } finally {
      client.release();
    }
  }

  static async removeGroupParticipant(
    conversationId: number,
    actorId: number,
    rawTargetUserId: unknown,
  ): Promise<RemoveGroupParticipantResult> {
    const targetId = toPositiveInt(rawTargetUserId);
    if (targetId === null) {
      throw new ConversationServiceError("Invalid user id", 400);
    }

    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const actor = await this.lockGroupForActor(client, conversationId, actorId);

      const { rows: members } = await client.query<{
        user_id: number;
        role: ParticipantRole;
      }>(
        `SELECT user_id, role FROM conversation_participants WHERE conversation_id = $1`,
        [conversationId],
      );
      const target = members.find((member) => Number(member.user_id) === targetId);
      if (!target) {
        throw new ConversationServiceError("Member not found", 404);
      }

      const isSelf = targetId === actorId;
      if (!isSelf && actor.role !== "owner") {
        throw new ConversationServiceError("Only the group owner can remove members", 403);
      }
      if (!isSelf && target.role === "owner") {
        throw new ConversationServiceError("The group owner cannot be removed", 403);
      }

      await client.query(
        `DELETE FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2`,
        [conversationId, targetId],
      );

      const remaining = members.filter((member) => Number(member.user_id) !== targetId);
      if (remaining.length === 0) {
        await client.query(`DELETE FROM conversation WHERE id = $1`, [conversationId]);
        await client.query("COMMIT");
        return { deleted: true, participantIds: [] };
      }

      if (target.role === "owner") {
        // Promote the earliest-joined remaining member.
        const { rows: promotionRows } = await client.query<{ user_id: number }>(
          `SELECT user_id FROM conversation_participants
           WHERE conversation_id = $1
           ORDER BY joined_at ASC, id ASC
           LIMIT 1`,
          [conversationId],
        );
        const newOwnerId = toPositiveInt(promotionRows[0]?.user_id ?? null);
        if (newOwnerId === null) {
          throw new Error("Failed to promote a new group owner");
        }
        await client.query(
          `UPDATE conversation_participants
           SET role = 'owner'
           WHERE conversation_id = $1 AND user_id = $2`,
          [conversationId, newOwnerId],
        );
      }

      await client.query("COMMIT");
      return {
        deleted: false,
        participantIds: remaining.map((member) => Number(member.user_id)),
      };
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof ConversationServiceError) throw error;
      const message = error instanceof Error ? error.message : "Unknown error";
      throw new Error(`Failed to remove group participant: ${message}`);
    } finally {
      client.release();
    }
  }

  static async deleteConversation(conversationId: number, actorId: number): Promise<number[]> {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const { rows: conversationRows } = await client.query<{
        id: number;
        type: string | null;
      }>(
        `SELECT id, type FROM conversation WHERE id = $1 FOR UPDATE`,
        [conversationId],
      );
      const conversation = conversationRows[0];
      if (!conversation) {
        throw new ConversationServiceError("Conversation not found", 404);
      }

      const { rows: memberRows } = await client.query<{ role: ParticipantRole }>(
        `SELECT role FROM conversation_participants
         WHERE conversation_id = $1 AND user_id = $2`,
        [conversationId, actorId],
      );
      const member = memberRows[0];
      if (!member) {
        throw new ConversationServiceError("Conversation not found", 404);
      }
      if (conversation.type === "group" && member.role !== "owner") {
        throw new ConversationServiceError("Only the group owner can delete the group", 403);
      }

      const { rows } = await client.query<{ user_id: number }>(
        `SELECT user_id FROM conversation_participants WHERE conversation_id = $1`,
        [conversationId],
      );
      const participantIds = rows.map((row) => Number(row.user_id));

      await client.query(`DELETE FROM conversation WHERE id = $1`, [conversationId]);
      await client.query("COMMIT");
      return participantIds;
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof ConversationServiceError) throw error;
      const message = error instanceof Error ? error.message : "Unknown error";
      throw new Error(`Failed to delete conversation: ${message}`);
    } finally {
      client.release();
    }
  }

  private static assertGroupName(name: unknown): string {
    if (typeof name !== "string" || name.trim().length === 0) {
      throw new ConversationServiceError("Group name is required", 400);
    }
    const trimmed = name.trim();
    if (trimmed.length > GROUP_NAME_MAX_LENGTH) {
      throw new ConversationServiceError(
        `Group name must be at most ${GROUP_NAME_MAX_LENGTH} characters`,
        400,
      );
    }
    return trimmed;
  }

  /**
   * Lock the conversation row and verify the actor is a participant in a group.
   * Must be called inside a transaction.
   */
  private static async lockGroupForActor(
    client: QueryRunner,
    conversationId: number,
    actorId: number,
  ): Promise<{ role: ParticipantRole }> {
    const { rows: convRows } = await client.query<{ id: number; type: string | null }>(
      `SELECT id, type FROM conversation WHERE id = $1 FOR UPDATE`,
      [conversationId],
    );
    const conversation = convRows[0];
    if (!conversation) {
      throw new ConversationServiceError("Conversation not found", 404);
    }
    if (conversation.type !== "group") {
      throw new ConversationServiceError(
        "Only group conversations support this action",
        400,
      );
    }

    const { rows: memberRows } = await client.query<{ role: ParticipantRole }>(
      `SELECT role FROM conversation_participants
       WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, actorId],
    );
    const member = memberRows[0];
    if (!member) {
      throw new ConversationServiceError("Conversation not found", 404);
    }
    return { role: member.role };
  }

  private static formatConversation(row: RawConversationRow): ConversationWithDetails {
    const createdAt =
      row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at;

    const fallbackViewer: ConversationParticipant = {
      user: {
        id: 0,
        name: null,
        avatar_url: null,
        status: null,
        last_seen: null,
      },
      role: "member",
      last_read_message_id: 0,
    };
    const rawViewer = row.viewer ?? fallbackViewer;
    const viewer: ConversationParticipant = {
      user: rawViewer.user,
      role: rawViewer.role === "owner" ? "owner" : "member",
      last_read_message_id: Number(rawViewer.last_read_message_id ?? 0),
    };

    const participants = (row.participants ?? []).map((participant) => ({
      user: participant.user,
      role: participant.role === "owner" ? ("owner" as const) : ("member" as const),
      last_read_message_id: Number(participant.last_read_message_id ?? 0),
    }));

    return {
      id: row.id,
      created_at: createdAt,
      type: row.type,
      name: row.name,
      participants,
      viewer,
      last_message: row.last_message ?? null,
      unread_count: Number(row.unread_count ?? 0),
      viewer_role: viewer.role,
      viewer_last_read_message_id: viewer.last_read_message_id,
    };
  }
}
