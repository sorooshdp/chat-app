"use client";

import { useEffect, useLayoutEffect, useRef, useCallback, useMemo, useState } from "react";
import type { JSX } from "react";
import { ArrowDown } from "lucide-react";
import type { ConversationWithDetails } from "@/lib/types/api";
import { getDisplayName } from "@/lib/utils/conversation";
import { countUnseenMessages, isNearBottom as isElementNearBottom } from "@/lib/utils/scroll";
import { ChatHeader, MessageList, MessageInput, type LocalMessage } from "@/components/chat";
import { useCurrentUser, useChatMessages, useChatSocket } from "@/hooks";

interface ChatWindowProps {
  conversation: ConversationWithDetails | null;
  onClose: () => void;
  isOtherUserOnline?: boolean;
}

export function ChatWindow({
  conversation,
  onClose,
  isOtherUserOnline = false,
}: ChatWindowProps): JSX.Element {
  const scrollContainerRef = useRef<HTMLElement | null>(null);

  /** Live scroll state, readable from callbacks without waiting for a render. */
  const isNearBottomRef = useRef(true);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [unseenCount, setUnseenCount] = useState(0);

  /**
   * Newest message that was visible while the user sat at the bottom. Newer
   * messages are counted from here, so the badge stays correct when the user
   * loads older pages or sends messages themselves.
   */
  const scrollAnchorRef = useRef<{ id: string; created_at: string } | null>(null);
  const messagesRef = useRef<LocalMessage[]>([]);
  /** Snapshot taken before prepending older messages, used to keep the viewport still. */
  const pendingPrependRef = useRef<{ height: number; top: number; firstId: string | null } | null>(null);

  const currentUserId = useCurrentUser();
  const conversationId = conversation?.id ?? null;

  const rememberNewestMessage = useCallback((): void => {
    const newest = messagesRef.current[messagesRef.current.length - 1];
    scrollAnchorRef.current = newest ? { id: newest.id, created_at: newest.created_at } : null;
  }, []);

  /**
   * Scroll to the newest message. Without `force` this is a no-op while the
   * user is reading history, so incoming messages no longer yank them away
   * from what they are reading.
   *
   * State is intentionally left to `handleScroll`: the scroll event is the
   * single source of truth, so a smooth scroll can never report "at bottom"
   * before it actually is.
   */
  const scrollToBottom = useCallback((force = false): void => {
    if (!force && !isNearBottomRef.current) return;

    const container = scrollContainerRef.current;
    if (!container) return;

    container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
  }, []);

  /**
   * Track the scroll position so we know whether the user is following the
   * conversation or reading back through history.
   */
  const handleScroll = useCallback((): void => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const nearBottom = isElementNearBottom(container);
    isNearBottomRef.current = nearBottom;
    setIsNearBottom(nearBottom);

    if (nearBottom) {
      rememberNewestMessage();
      setUnseenCount(0);
      return;
    }

    setUnseenCount(countUnseenMessages(messagesRef.current, scrollAnchorRef.current, currentUserId));
  }, [currentUserId, rememberNewestMessage]);

  const {
    messages,
    setMessages,
    messageInput,
    isLoading,
    hasMoreMessages,
    isLoadingMore,
    handleInputChange,
    handleSendMessage,
    handleLoadMore: loadMoreMessages,
    handleRetry,
    handleDeleteMessage,
    loadInitialMessages,
    typingTimeoutRef,
    editingMessage,
    replyingTo,
    handleEditInit,
    handleReplyInit,
    handleCancelAction,
  } = useChatMessages({
    conversationId,
    currentUserId,
    onScrollToBottom: scrollToBottom,
  });

  const { isTyping } = useChatSocket({
    conversationId,
    currentUserId,
    setMessages,
    onScrollToBottom: scrollToBottom,
    typingTimeoutRef,
  });

  // Switching conversations starts a fresh viewport: jump to the newest
  // message and forget the previous conversation's unread count.
  useEffect(() => {
    if (conversationId === null) return undefined;

    isNearBottomRef.current = true;
    setIsNearBottom(true);
    setUnseenCount(0);
    scrollAnchorRef.current = null;
    messagesRef.current = [];
    pendingPrependRef.current = null;

    void loadInitialMessages();

    const frame = requestAnimationFrame(() => scrollToBottom(true));
    return () => cancelAnimationFrame(frame);
  }, [conversationId, loadInitialMessages, scrollToBottom]);

  /**
   * Auto-scroll only while the user is at the bottom. Otherwise keep the
   * viewport where it is and surface a "new messages" indicator instead.
   */
  useEffect(() => {
    messagesRef.current = messages;

    const newest = messages[messages.length - 1] ?? null;
    const newestChanged = newest !== null && newest.id !== scrollAnchorRef.current?.id;

    if (isNearBottomRef.current) {
      if (newestChanged) {
        scrollToBottom(true);
      }
      rememberNewestMessage();
      setUnseenCount(0);
      return;
    }

    setUnseenCount(countUnseenMessages(messages, scrollAnchorRef.current, currentUserId));
  }, [messages, currentUserId, rememberNewestMessage, scrollToBottom]);

  /**
   * Loading older messages prepends content above the viewport, which would
   * otherwise shove everything down by the height of the loaded page.
   */
  useLayoutEffect(() => {
    const pending = pendingPrependRef.current;
    const container = scrollContainerRef.current;
    if (!pending || !container) return;

    const first = messages[0];
    if (!first || first.id === pending.firstId) return;

    pendingPrependRef.current = null;
    const delta = container.scrollHeight - pending.height;
    if (delta > 0) {
      container.scrollTop = pending.top + delta;
    }
  }, [messages]);

  const handleLoadMore = useCallback((): void => {
    const container = scrollContainerRef.current;
    const first = messagesRef.current[0];
    if (container) {
      pendingPrependRef.current = {
        height: container.scrollHeight,
        top: container.scrollTop,
        firstId: first?.id ?? null,
      };
    }
    void loadMoreMessages();
  }, [loadMoreMessages]);

  /**
   * Sending is an explicit request to see the latest message, so it always
   * jumps to the bottom even when the user was reading history. Editing must
   * not move the viewport.
   */
  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>): void => {
      if (!editingMessage && messageInput.trim().length > 0) {
        scrollToBottom(true);
      }
      void handleSendMessage(event);
    },
    [editingMessage, handleSendMessage, messageInput, scrollToBottom],
  );

  /**
   * Derive the other participant. For DMs this is the user whose
   * name/avatar should be shown in the header. For groups we return
   * null and the header falls back to the group name.
   */
  const otherParticipant = useMemo(() => {
    if (!conversation) return null;
    if (conversation.type === "group") return null;
    if (currentUserId === null) return conversation.participants[0] ?? null;
    return (
      conversation.participants.find((p) => p.user.id !== currentUserId) ??
      conversation.participants[0] ??
      null
    );
  }, [conversation, currentUserId]);

  if (!conversation) {
    return (
      <main className="flex-1 hidden md:flex items-center justify-center bg-linear-to-br from-black via-slate-900 to-blue-950">
        <div className="text-center">
          <p className="text-slate-400 text-lg">
            Select a conversation to start chatting
          </p>
        </div>
      </main>
    );
  }

  const displayName = getDisplayName(conversation);
  const avatarUrl = otherParticipant?.user.avatar_url ?? null;

  return (
    <main className="relative flex-1 flex flex-col h-screen md:h-screen bg-linear-to-br from-black via-slate-900 to-blue-950 overflow-hidden">
      <ChatHeader
        displayName={displayName}
        avatarUrl={avatarUrl}
        isOnline={isOtherUserOnline}
        onBack={onClose}
      />

      <MessageList
        containerRef={scrollContainerRef}
        onScroll={handleScroll}
        messages={messages}
        currentUserId={currentUserId}
        isLoading={isLoading}
        hasMoreMessages={hasMoreMessages}
        isLoadingMore={isLoadingMore}
        isTyping={isTyping}
        onLoadMore={handleLoadMore}
        onRetry={handleRetry}
        onDelete={handleDeleteMessage}
        onEdit={handleEditInit}
        onReply={handleReplyInit}
      />

      {!isNearBottom && (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          aria-label={unseenCount > 0 ? `Jump to ${unseenCount} new messages` : "Jump to latest messages"}
          className="absolute bottom-24 right-4 md:right-6 z-10 inline-flex items-center gap-2 rounded-full bg-blue-600 pl-3 pr-4 py-2 text-sm font-medium text-white shadow-lg shadow-black/40 transition-colors hover:bg-blue-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
        >
          <span className="relative flex h-6 w-6 items-center justify-center rounded-full bg-blue-500/60">
            <ArrowDown className="h-4 w-4" />
            {unseenCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-4 rounded-full bg-white px-1 text-[10px] font-bold leading-4 text-blue-700">
                {unseenCount > 99 ? "99+" : unseenCount}
              </span>
            )}
          </span>
          {unseenCount > 0
            ? `${unseenCount} new message${unseenCount === 1 ? "" : "s"}`
            : "Latest messages"}
        </button>
      )}

      <MessageInput
        value={messageInput}
        onChange={handleInputChange}
        onSubmit={handleSubmit}
        editingMessage={editingMessage}
        replyingTo={replyingTo}
        onCancelAction={handleCancelAction}
      />
    </main>
  );
}
