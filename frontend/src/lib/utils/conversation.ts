import type { ConversationWithDetails } from "@/lib/types/api";

/**
 * Compare ids that may arrive as numbers or numeric strings.
 *
 * The database used to return bigint ids as strings, so conversations fetched
 * over HTTP and conversations received over Socket.IO could disagree on the
 * type. Strict `===` then misses the existing row and the list grows a
 * duplicate.
 */
export function isSameId(left: unknown, right: unknown): boolean {
  const leftId = Number(left);
  const rightId = Number(right);
  return Number.isFinite(leftId) && Number.isFinite(rightId) && leftId === rightId;
}

/**
 * Identity used to detect duplicate rows. Two DMs with the same person are
 * always the same chat, even when an older backend created a second row with
 * a different conversation id. Groups are identified by their id.
 */
export function conversationIdentity(conversation: ConversationWithDetails): string {
  if (conversation.type === "dm" && conversation.participants.length === 1) {
    const otherUserId = conversation.participants[0]?.user.id;
    if (otherUserId != null && Number.isFinite(Number(otherUserId))) {
      return `dm:${Number(otherUserId)}`;
    }
  }

  return `id:${Number(conversation.id)}`;
}

/** Prefer the row that has messages, then the one with the newest activity. */
function preferConversation(
  candidate: ConversationWithDetails,
  current: ConversationWithDetails,
): boolean {
  if (!!candidate.last_message !== !!current.last_message) {
    return !!candidate.last_message;
  }

  const candidateTime = Date.parse(candidate.last_message?.created_at ?? candidate.created_at);
  const currentTime = Date.parse(current.last_message?.created_at ?? current.created_at);
  return candidateTime > currentTime;
}

/** A duplicate DM created by an older backend: adopt the row with history. */
function adoptsIncoming(
  existing: ConversationWithDetails,
  incoming: ConversationWithDetails,
): boolean {
  return !existing.last_message && incoming.last_message !== null;
}

/**
 * Add a conversation, or replace the row that already represents the same
 * chat. Used for both the HTTP create response and `conversation:new` events
 * so the same DM cannot be added twice.
 */
export function upsertConversation(
  conversations: ConversationWithDetails[],
  incoming: ConversationWithDetails,
): ConversationWithDetails[] {
  const byId = conversations.findIndex((conversation) => isSameId(conversation.id, incoming.id));
  if (byId !== -1) {
    const next = [...conversations];
    next[byId] = incoming;
    return dedupeConversations(next);
  }

  const identity = conversationIdentity(incoming);
  const byChat = conversations.findIndex(
    (conversation) => conversationIdentity(conversation) === identity,
  );
  if (byChat !== -1) {
    const existing = conversations[byChat]!;
    if (adoptsIncoming(existing, incoming)) {
      const next = [...conversations];
      next[byChat] = incoming;
      return dedupeConversations(next);
    }
    return dedupeConversations(conversations);
  }

  return dedupeConversations([incoming, ...conversations]);
}

/**
 * The id of the row that `upsertConversation` keeps for `incoming`, so callers
 * can select it without duplicating the replacement rules.
 */
export function survivingConversationId(
  conversations: ConversationWithDetails[],
  incoming: ConversationWithDetails,
): number {
  const existing = findConversation(conversations, incoming);
  if (!existing) return incoming.id;
  return adoptsIncoming(existing, incoming) ? incoming.id : existing.id;
}

/** Find the row that represents the same chat as `incoming`. */
export function findConversation(
  conversations: ConversationWithDetails[],
  incoming: ConversationWithDetails,
): ConversationWithDetails | undefined {
  return conversations.find(
    (conversation) =>
      isSameId(conversation.id, incoming.id) ||
      conversationIdentity(conversation) === conversationIdentity(incoming),
  );
}

/**
 * Drop conversations that represent the same chat. Server-rendered data is
 * the main source: older deployments could return the same DM more than once.
 */
export function dedupeConversations(
  conversations: ConversationWithDetails[],
): ConversationWithDetails[] {
  const best = new Map<string, ConversationWithDetails>();

  for (const conversation of conversations) {
    const identity = conversationIdentity(conversation);
    const current = best.get(identity);
    if (!current || preferConversation(conversation, current)) {
      best.set(identity, conversation);
    }
  }

  return conversations.filter(
    (conversation) => best.get(conversationIdentity(conversation)) === conversation,
  );
}

export function getDisplayName(conversation: ConversationWithDetails): string {
  if (conversation.type === "group" && conversation.name) {
    return conversation.name;
  }

  const names = conversation.participants
    .map((p) => p.user.name)
    .filter((name): name is string => name !== null);

  return names.length > 0 ? names.join(", ") : "Unknown";
}

/**
 * A message is read by everyone when every other participant's read cursor is
 * at or past it. Returns null for a group with no other members so own
 * messages stay on a single check.
 */
export function getSharedReadCursor(conversation: ConversationWithDetails): number | null {
  if (conversation.participants.length === 0) return null;

  return conversation.participants.reduce((lowest, participant) => {
    const cursor = Number(participant.last_read_message_id) || 0;
    return Math.min(lowest, cursor);
  }, Number.MAX_SAFE_INTEGER);
}

/** Sender label shown before a group's last-message preview. */
export function getLastMessageSenderLabel(conversation: ConversationWithDetails): string | null {
  const lastMessage = conversation.last_message;
  if (!lastMessage) return null;

  if (isSameId(lastMessage.sender_id, conversation.viewer.user.id)) {
    return "You";
  }

  const sender = conversation.participants.find((participant) =>
    isSameId(participant.user.id, lastMessage.sender_id),
  );
  return sender?.user.name ?? "Unknown";
}

export interface ReadReceiptEvent {
  conversationId: number;
  readBy: number;
  upToMessageId?: number | null;
}

/**
 * Apply a `messages:read` event to the conversation list.
 *
 * Own receipts advance the viewer cursor and clear their unread count. Other
 * participants' receipts advance that participant's cursor, which feeds the
 * double-check calculation.
 */
export function applyReadReceipt(
  conversations: ConversationWithDetails[],
  event: ReadReceiptEvent,
  currentUserId: number | null,
): ConversationWithDetails[] {
  return conversations.map((conversation) => {
    if (!isSameId(conversation.id, event.conversationId)) return conversation;

    const upTo = event.upToMessageId;
    const isSelf = isSameId(event.readBy, currentUserId);

    if (isSelf) {
      const currentCursor = Number(conversation.viewer.last_read_message_id) || 0;
      const nextCursor = upTo != null ? Math.max(currentCursor, Number(upTo)) : Number.MAX_SAFE_INTEGER;
      return {
        ...conversation,
        unread_count: 0,
        viewer: {
          ...conversation.viewer,
          last_read_message_id: nextCursor,
        },
        viewer_last_read_message_id: nextCursor,
      };
    }

    return {
      ...conversation,
      participants: conversation.participants.map((participant) => {
        if (!isSameId(participant.user.id, event.readBy)) return participant;
        const currentCursor = Number(participant.last_read_message_id) || 0;
        const nextCursor =
          upTo != null ? Math.max(currentCursor, Number(upTo)) : Number.MAX_SAFE_INTEGER;
        return { ...participant, last_read_message_id: nextCursor };
      }),
    };
  });
}
