export interface ReplyPreview {
  senderName: string | null;
  content: string;
}

/** Shape of the denormalized parent the API/socket attaches to a reply. */
export interface EmbeddedReply {
  content: string | null;
  sender: { name: string | null };
}

/** The subset of a message needed to resolve its quoted preview. */
export interface ReplySource {
  reply_to?: EmbeddedReply | null | undefined;
  reply_to_id?: string | null | undefined;
}

/** The subset of a message needed to act as a reply target. */
export interface ReplyTarget {
  content: string;
  sender: { name: string | null };
  is_deleted?: boolean | undefined;
}

export const DELETED_REPLY_CONTENT = "This message was deleted";

/**
 * Resolve the quoted preview shown above a message.
 *
 * The server denormalizes the parent onto every reply (`reply_to`), but that
 * snapshot is not always available on the client:
 * - a socket payload from an older backend build may only carry `reply_to_id`;
 * - a reply can arrive before its parent page has been fetched;
 * - optimistic messages only know the id of the message being replied to.
 *
 * Resolving at render time from `reply_to_id` keeps the quote visible for every
 * participant, instead of only for the sender who still holds it in local state.
 */
export function resolveReplyPreview(
  message: ReplySource,
  messagesById: ReadonlyMap<string, ReplyTarget>,
): ReplyPreview | null {
  // Prefer the live parent from the list: it stays correct after the parent is
  // edited or deleted, and it is the only source available to a recipient when
  // the payload does not embed the parent.
  const parentId = message.reply_to_id;
  if (parentId) {
    const parent = messagesById.get(parentId);
    if (parent) {
      return {
        senderName: parent.sender?.name ?? null,
        content: parent.is_deleted ? DELETED_REPLY_CONTENT : parent.content,
      };
    }
  }

  // Fall back to the snapshot the server denormalized onto the reply.
  const embedded = message.reply_to;
  if (embedded) {
    return {
      senderName: embedded.sender?.name ?? null,
      content: embedded.content ?? "",
    };
  }

  return null;
}
