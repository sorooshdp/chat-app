/** Pixels from the bottom that still count as "at the bottom". */
export const NEAR_BOTTOM_THRESHOLD_PX = 80;

interface ScrollMetrics {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}

/** True when the scrolled element is at (or within the threshold of) its bottom. */
export function isNearBottom(element: ScrollMetrics, threshold = NEAR_BOTTOM_THRESHOLD_PX): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold;
}

interface ScrollAnchor {
  id: string;
  created_at: string;
}

interface CountableMessage {
  id: string;
  created_at: string;
  sender_id: number;
  isLocal?: boolean;
}

interface ReadableMessage extends CountableMessage {
  is_deleted?: boolean;
}

/**
 * The oldest unread message from someone else, used as the initial scroll
 * target when opening a conversation with unseen messages.
 *
 * `lastReadMessageId` is the viewer's per-participant read cursor; every
 * message with an id above it and a different sender is unread.
 */
export function firstUnreadMessageId<T extends ReadableMessage>(
  messages: readonly T[],
  currentUserId: number | null,
  lastReadMessageId: number = 0,
): string | null {
  if (currentUserId === null) return null;

  const unread = messages.find((message) => {
    if (message.isLocal) return false;
    if (message.sender_id === currentUserId) return false;
    if (message.is_deleted) return false;

    const messageId = Number(message.id);
    return Number.isSafeInteger(messageId) && messageId > lastReadMessageId;
  });
  return unread?.id ?? null;
}

/**
 * Count messages the user has not seen yet.
 *
 * `anchor` is the newest message that was visible when the user was last at
 * the bottom of the list. Anchoring on the id keeps the count stable when
 * older pages are prepended (those messages sit before the anchor), while the
 * timestamp fallback covers local message ids that have since been replaced
 * by their server ids.
 */
export function countUnseenMessages<T extends CountableMessage>(
  messages: readonly T[],
  anchor: ScrollAnchor | null,
  currentUserId: number | null,
): number {
  if (anchor === null || currentUserId === null) return 0;

  const anchorIndex = messages.findIndex((message) => message.id === anchor.id);
  const anchorTime = Date.parse(anchor.created_at);

  return messages.filter((message, index) => {
    if (message.isLocal) return false;
    if (message.sender_id === currentUserId) return false;
    if (anchorIndex !== -1) return index > anchorIndex;
    return Number.isFinite(anchorTime) && Date.parse(message.created_at) > anchorTime;
  }).length;
}
