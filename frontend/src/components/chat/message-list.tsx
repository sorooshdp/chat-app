"use client";

import type { JSX } from "react";
import { forwardRef, useMemo } from "react";
import { Loader2 } from "lucide-react";
import { MessageBubble, MessageStatus } from "./message-bubble";
import { TypingIndicator } from "./typing-indicator";
import { resolveReplyPreview } from "@/lib/utils/reply";

export interface LocalMessage {
  id: string;
  content: string;
  created_at: string;
  sender_id: number;
  sender: {
    id: number;
    name: string | null;
    avatar_url: string | null;
  };
  status: MessageStatus;
  isLocal: boolean;
  is_edited?: boolean;
  is_deleted?: boolean;
  reply_to?: { content: string | null; sender: { name: string | null } } | null;
  reply_to_id?: string | null;
}

interface MessageListProps {
  messages: LocalMessage[];
  currentUserId: number | null;
  /**
   * Highest own-message id that every other participant has read. Null when
   * there is nobody else (solo group), which keeps ticks on a single check.
   */
  sharedReadCursor?: number | null;
  /** First unread message id, rendered with a "New messages" divider. */
  unreadDividerId?: string | null;
  isLoading: boolean;
  hasMoreMessages: boolean;
  isLoadingMore: boolean;
  isTyping: boolean;
  onLoadMore: () => void;
  onRetry: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit?: (id: string, content: string) => void;
  onReply?: (id: string, senderName: string | null, content: string) => void;
  /**
   * The scrollable container. Owned by the parent so it can read scroll
   * position (to decide whether to auto-scroll) and restore it when older
   * messages are prepended.
   */
  containerRef?: React.RefObject<HTMLElement | null>;
  onScroll?: React.UIEventHandler<HTMLElement>;
}

export const MessageList = forwardRef<HTMLDivElement, MessageListProps>(function MessageList(
  {
    messages,
    currentUserId,
    sharedReadCursor = null,
    unreadDividerId = null,
    isLoading,
    hasMoreMessages,
    isLoadingMore,
    isTyping,
    onLoadMore,
    onRetry,
    onDelete,
    onEdit,
    onReply,
    containerRef,
    onScroll,
  },
  ref,
): JSX.Element {
  // The parent of a reply is not always embedded in the message itself, so
  // resolve quoted previews against the messages that are already loaded.
  // This is what makes the reply block render for the recipient of a DM and
  // not only for the sender who still holds the parent in optimistic state.
  const messagesById = useMemo(() => {
    const byId = new Map<string, LocalMessage>();
    for (const message of messages) {
      byId.set(message.id, message);
    }
    return byId;
  }, [messages]);

  if (isLoading) {
    return (
      <section ref={containerRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-6 py-6 min-h-0">
        <div className="flex flex-col gap-4">
          {[...Array(5)].map((_, i) => (
            <div key={i} className={`flex ${i % 2 === 0 ? "justify-start" : "justify-end"}`}>
              <div className={`rounded-2xl px-4 py-3 ${i % 2 === 0 ? "bg-slate-800" : "bg-blue-600/50"} animate-pulse`}>
                <div className="h-4 w-32 bg-slate-600 rounded mb-2" />
                <div className="h-3 w-20 bg-slate-700 rounded" />
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (messages.length === 0) {
    return (
      <section ref={containerRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-6 py-6 min-h-0">
        <div className="flex items-center justify-center h-full">
          <p className="text-slate-400 text-center">No messages yet. Start the conversation!</p>
        </div>
      </section>
    );
  }

  return (
    <section ref={containerRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-6 py-6 min-h-0">
      <div className="space-y-4">
        {hasMoreMessages && (
          <div className="flex justify-center mb-4">
            <button
              onClick={onLoadMore}
              disabled={isLoadingMore}
              className="px-4 py-2 text-sm text-blue-400 hover:text-blue-300 disabled:text-slate-500 flex items-center gap-2 transition"
            >
              {isLoadingMore ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading...
                </>
              ) : (
                "Load older messages"
              )}
            </button>
          </div>
        )}

        {messages.map((message) => {
          const isOwnMessage = currentUserId !== null && message.sender_id === currentUserId;
          const messageId = Number(message.id);
          const isRead =
            sharedReadCursor !== null &&
            Number.isSafeInteger(messageId) &&
            messageId > 0 &&
            messageId <= sharedReadCursor;

          return (
            <div key={message.id}>
              {unreadDividerId === message.id && (
                <div className="flex items-center gap-3 my-4" role="separator" aria-label="New messages">
                  <div className="h-px flex-1 bg-blue-500/40" />
                  <span className="text-xs font-medium uppercase tracking-wide text-blue-400">
                    New messages
                  </span>
                  <div className="h-px flex-1 bg-blue-500/40" />
                </div>
              )}
              <MessageBubble
                id={message.id}
                content={message.content}
                createdAt={message.created_at}
                senderName={message.sender.name}
                isOwnMessage={isOwnMessage}
                status={message.status}
                isRead={isRead}
                isEdited={message.is_edited ?? false}
                isDeleted={message.is_deleted ?? false}
                replyTo={resolveReplyPreview(message, messagesById)}
                onRetry={onRetry}
                onDelete={onDelete}
                onEdit={onEdit}
                onReply={onReply}
              />
            </div>
          );
        })}
        {isTyping && <TypingIndicator />}

        <div ref={ref} />
      </div>
    </section>
  );
});
