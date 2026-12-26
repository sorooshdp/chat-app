"use client";

import { useEffect, useLayoutEffect, useRef, useCallback, useMemo, useState } from "react";
import type { JSX } from "react";
import { ArrowDown } from "lucide-react";
import type { ConversationWithDetails } from "@/lib/types/api";
import { getDisplayName, getSharedReadCursor } from "@/lib/utils/conversation";
import { getAuthToken } from "@/lib/utils/auth";
import { deleteConversation } from "@/lib/utils/api";
import {
  countUnseenMessages,
  firstUnreadMessageId,
  isNearBottom as isElementNearBottom,
} from "@/lib/utils/scroll";
import { markConversationRead } from "@/lib/socket";
import { ChatHeader, MessageList, MessageInput, type LocalMessage } from "@/components/chat";
import { GroupInfoPanel } from "@/components/chat/group-info-panel";
import { useCurrentUser, useChatMessages, useChatSocket } from "@/hooks";

interface ChatWindowProps {
  conversation: ConversationWithDetails | null;
  onClose: () => void;
  isOtherUserOnline?: boolean;
  onlineUsers?: Set<number>;
  onConversationRead?: (conversationId: number, upToMessageId: number) => void;
  onConversationUpdated?: (conversation: ConversationWithDetails) => void;
  onConversationRemoved?: (conversationId: number) => void;
  onReadingChange?: (conversationId: number, reading: boolean) => void;
  isSidebarOpen?: boolean;
  onOpenSidebar?: () => void;
}

function isPageActive(): boolean {
  if (typeof document === "undefined") return false;
  if (document.visibilityState !== "visible") return false;
  return typeof document.hasFocus !== "function" || document.hasFocus();
}

export function ChatWindow({
  conversation,
  onClose,
  isOtherUserOnline = false,
  onlineUsers,
  onConversationRead,
  onConversationUpdated,
  onConversationRemoved,
  onReadingChange,
  isSidebarOpen = true,
  onOpenSidebar,
}: ChatWindowProps): JSX.Element {
  const scrollContainerRef = useRef<HTMLElement | null>(null);

  /** Live scroll state, readable from callbacks without waiting for a render. */
  const isNearBottomRef = useRef(true);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [unseenCount, setUnseenCount] = useState(0);
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [unreadDividerId, setUnreadDividerId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeletingConversation, setIsDeletingConversation] = useState(false);
  const deletingConversationRef = useRef(false);

  /**
   * Newest message that was visible while the user sat at the bottom. Newer
   * messages are counted from here, so the badge stays correct when the user
   * loads older pages or sends messages themselves.
   */
  const scrollAnchorRef = useRef<{ id: string; created_at: string } | null>(null);
  const messagesRef = useRef<LocalMessage[]>([]);
  /** Snapshot taken before prepending older messages, used to keep the viewport still. */
  const pendingPrependRef = useRef<{ height: number; top: number; firstId: string | null } | null>(null);
  const hasPositionedInitialRef = useRef(false);
  const lastReadMarkedIdRef = useRef(Number(conversation?.viewer.last_read_message_id) || 0);
  const viewerCursorRef = useRef(Number(conversation?.viewer.last_read_message_id) || 0);

  useEffect(() => {
    viewerCursorRef.current = Number(conversation?.viewer.last_read_message_id) || 0;
  }, [conversation?.viewer.last_read_message_id]);

  const currentUserId = useCurrentUser();
  const conversationId = conversation?.id ?? null;

  const rememberNewestMessage = useCallback((): void => {
    const newest = messagesRef.current[messagesRef.current.length - 1];
    scrollAnchorRef.current = newest ? { id: newest.id, created_at: newest.created_at } : null;
  }, []);

  const reportReading = useCallback(
    (nearBottom: boolean): void => {
      if (conversationId !== null) {
        onReadingChange?.(conversationId, nearBottom && isPageActive());
      }
    },
    [conversationId, onReadingChange],
  );

  const updateNearBottom = useCallback(
    (nearBottom: boolean): void => {
      isNearBottomRef.current = nearBottom;
      setIsNearBottom(nearBottom);
      reportReading(nearBottom);
    },
    [reportReading],
  );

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
    syncMissedMessages,
    typingTimeoutRef,
    editingMessage,
    replyingTo,
    handleEditInit,
    handleReplyInit,
    handleCancelAction,
  } = useChatMessages({
    conversationId,
    currentUserId,
  });

  const { isTyping } = useChatSocket({
    conversationId,
    currentUserId,
    setMessages,
    onScrollToBottom: scrollToBottom,
    onRoomJoined: syncMissedMessages,
    typingTimeoutRef,
  });

  // Keep the local cursor at least as new as the one the server/live events
  // put on the conversation, so other tabs never trigger duplicate receipts.
  useEffect(() => {
    const cursor = Number(conversation?.viewer.last_read_message_id) || 0;
    if (cursor > lastReadMarkedIdRef.current) {
      lastReadMarkedIdRef.current = cursor;
    }
  }, [conversation?.viewer.last_read_message_id]);

  /**
   * Mark the conversation read only when the user is actually looking at the
   * latest messages: the chat is open, the page is visible/focused, and the
   * viewport is at the bottom. Scrolled-up history and background tabs stay
   * unread until the user returns to the newest message.
   */
  const markVisibleMessagesRead = useCallback((): void => {
    if (conversationId === null || currentUserId === null) return;
    if (!isNearBottomRef.current || !isPageActive()) return;

    const newestUnread = [...messagesRef.current]
      .reverse()
      .find((message) => {
        if (message.isLocal) return false;
        if (message.sender_id === currentUserId) return false;
        if (message.is_deleted) return false;
        const messageId = Number(message.id);
        return (
          Number.isSafeInteger(messageId) && messageId > lastReadMarkedIdRef.current
        );
      });
    if (!newestUnread) return;

    const upToMessageId = Number(newestUnread.id);
    if (!Number.isSafeInteger(upToMessageId) || upToMessageId <= 0) return;
    if (upToMessageId <= lastReadMarkedIdRef.current) return;

    lastReadMarkedIdRef.current = upToMessageId;
    markConversationRead(conversationId, upToMessageId);
    onConversationRead?.(conversationId, upToMessageId);
  }, [conversationId, currentUserId, onConversationRead]);

  /**
   * Track the scroll position so we know whether the user is following the
   * conversation or reading back through history.
   */
  const handleScroll = useCallback((): void => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const nearBottom = isElementNearBottom(container);
    updateNearBottom(nearBottom);

    if (nearBottom) {
      rememberNewestMessage();
      setUnseenCount(0);
      markVisibleMessagesRead();
      return;
    }

    setUnseenCount(countUnseenMessages(messagesRef.current, scrollAnchorRef.current, currentUserId));
  }, [currentUserId, rememberNewestMessage, updateNearBottom, markVisibleMessagesRead]);

  // Switching conversations starts a fresh viewport and forgets the previous
  // conversation's unread count. The initial position is chosen once the
  // messages finish loading.
  useEffect(() => {
    if (conversationId === null) return undefined;

    isNearBottomRef.current = true;
    scrollAnchorRef.current = null;
    messagesRef.current = [];
    pendingPrependRef.current = null;
    hasPositionedInitialRef.current = false;
    lastReadMarkedIdRef.current = viewerCursorRef.current;
    void loadInitialMessages();
    return undefined;
  }, [conversationId, loadInitialMessages]);

  useEffect(() => {
    if (conversationId === null) return undefined;
    return () => {
      onReadingChange?.(conversationId, false);
    };
  }, [conversationId, onReadingChange]);

  /**
   * First render after messages load: if there are unread messages, start at
   * the oldest unread one so the user reads them in order instead of landing
   * at the bottom with the earlier unread messages already marked seen.
   */
  useLayoutEffect(() => {
    if (conversationId === null || isLoading || hasPositionedInitialRef.current) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    hasPositionedInitialRef.current = true;
    messagesRef.current = messages;
    rememberNewestMessage();

    const firstUnreadId = firstUnreadMessageId(
      messages,
      currentUserId,
      viewerCursorRef.current,
    );
    setUnreadDividerId(firstUnreadId);
    const target = firstUnreadId
      ? container.querySelector<HTMLElement>(`[data-message-id="${firstUnreadId}"]`)
      : null;

    if (target) {
      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const targetTop = container.scrollTop + targetRect.top - containerRect.top;
      container.scrollTop = Math.max(0, targetTop - 12);
    } else {
      container.scrollTop = container.scrollHeight;
    }

    const nearBottom = isElementNearBottom(container);
    isNearBottomRef.current = nearBottom;
    setIsNearBottom(nearBottom);
    setUnseenCount(0);
    reportReading(nearBottom);
    if (nearBottom) {
      markVisibleMessagesRead();
    }
  }, [
    conversationId,
    isLoading,
    messages,
    currentUserId,
    rememberNewestMessage,
    reportReading,
    markVisibleMessagesRead,
  ]);

  /**
   * Re-evaluate read state when the tab becomes visible/focused or the user
   * switches away from the app.
   */
  useEffect(() => {
    const handleActivityChange = (): void => {
      reportReading(isNearBottomRef.current);
      markVisibleMessagesRead();
    };

    document.addEventListener("visibilitychange", handleActivityChange);
    window.addEventListener("focus", handleActivityChange);
    window.addEventListener("blur", handleActivityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleActivityChange);
      window.removeEventListener("focus", handleActivityChange);
      window.removeEventListener("blur", handleActivityChange);
    };
  }, [reportReading, markVisibleMessagesRead]);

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
      markVisibleMessagesRead();
      return;
    }

    setUnseenCount(countUnseenMessages(messages, scrollAnchorRef.current, currentUserId));
  }, [messages, currentUserId, rememberNewestMessage, scrollToBottom, markVisibleMessagesRead]);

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

  const canDeleteConversation = useMemo(() => {
    if (!conversation) return false;
    if (conversation.type !== "group") return true;
    return conversation.viewer.role === "owner";
  }, [conversation]);

  const handleDeleteConversation = useCallback(async (): Promise<void> => {
    if (!conversation || !canDeleteConversation || deletingConversationRef.current) return;

    const isGroup = conversation.type === "group";
    const displayName = getDisplayName(conversation);
    const confirmation = isGroup
      ? `Delete "${displayName}" for everyone? This cannot be undone.`
      : `Delete conversation with ${displayName}? This will remove it for both participants.`;
    if (!window.confirm(confirmation)) return;

    const token = getAuthToken();
    if (!token) {
      setDeleteError("Authentication error. Please log in again.");
      return;
    }

    deletingConversationRef.current = true;
    setIsDeletingConversation(true);
    setDeleteError(null);
    try {
      await deleteConversation(conversation.id, token);
      onConversationRemoved?.(conversation.id);
      onClose();
    } catch (error) {
      console.error("Error deleting conversation:", error);
      setDeleteError(
        error instanceof Error ? error.message : "Failed to delete conversation",
      );
    } finally {
      deletingConversationRef.current = false;
      setIsDeletingConversation(false);
    }
  }, [conversation, canDeleteConversation, onConversationRemoved, onClose]);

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
  const isGroup = conversation.type === "group";
  const memberCount = conversation.participants.length + 1;
  const onlineMemberCount =
    1 +
    (onlineUsers
      ? conversation.participants.filter((participant) =>
          onlineUsers.has(Number(participant.user.id)),
        ).length
      : 0);
  const sharedReadCursor = getSharedReadCursor(conversation);

  return (
    <main className="relative flex-1 flex flex-col h-screen md:h-screen bg-linear-to-br from-black via-slate-900 to-blue-950 overflow-hidden">
      <ChatHeader
        displayName={displayName}
        avatarUrl={avatarUrl}
        isOnline={isOtherUserOnline}
        isGroup={isGroup}
        memberSummary={
          isGroup ? `${memberCount} members · ${onlineMemberCount} online` : null
        }
        onOpenInfo={isGroup ? () => setShowGroupInfo(true) : undefined}
        onOpenSidebar={isSidebarOpen ? undefined : onOpenSidebar}
        onDeleteConversation={
          canDeleteConversation ? () => void handleDeleteConversation() : undefined
        }
        isDeletingConversation={isDeletingConversation}
        onBack={onClose}
      />

      {deleteError && (
        <p
          role="alert"
          className="mx-4 mt-3 rounded-lg border border-red-900 bg-red-900/20 px-3 py-2 text-sm text-red-300"
        >
          {deleteError}
        </p>
      )}

      <MessageList
        containerRef={scrollContainerRef}
        onScroll={handleScroll}
        messages={messages}
        currentUserId={currentUserId}
        sharedReadCursor={sharedReadCursor}
        unreadDividerId={unreadDividerId}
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

      {isGroup && showGroupInfo && (
        <GroupInfoPanel
          conversation={conversation}
          onClose={() => setShowGroupInfo(false)}
          onConversationUpdated={(updated) => onConversationUpdated?.(updated)}
          onConversationRemoved={(removedId) => {
            setShowGroupInfo(false);
            onConversationRemoved?.(removedId);
            onClose();
          }}
        />
      )}
    </main>
  );
}
