"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import type { JSX, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { ConversationList } from "@/components/common/conversation-list";
import { ConversationRail } from "@/components/common/conversation-rail";
import { CreateGroupDialog } from "@/components/common/create-group-dialog";
import { DashboardSidebar } from "@/components/common/dashboard-sidebar";
import { ChatWindow } from "@/components/common/chat-window";
import { ProfileSettingsDialog } from "@/components/common/profile-settings-dialog";
import type { ConversationWithDetails } from "@/lib/types/api";
import {
  connectSocket,
  disconnectSocket,
  onConversationDetails,
  onConversationRemoved,
  onConversationUpdate,
  onMessagesRead,
  onNewConversation,
  onPresenceOnline,
  onPresenceOffline,
  onPresenceList,
  onSocketReconnect,
} from "@/lib/socket";
import { getAuthToken, getCurrentUserId, clearAuthToken } from "@/lib/utils/auth";
import { ApiError, fetchConversation, fetchConversations } from "@/lib/utils/api";
import {
  applyReadReceipt,
  dedupeConversations,
  isSameId,
  survivingConversationId,
  upsertConversation,
} from "@/lib/utils/conversation";

interface DashboardClientProps {
  /** Optional seed, used by tests or future server-rendered entry points. */
  initialConversations?: ConversationWithDetails[];
}

const DEFAULT_CONVERSATION_LIST_WIDTH = 320;
const MIN_CONVERSATION_LIST_WIDTH = 200;
const MAX_CONVERSATION_LIST_WIDTH = 480;
const COLLAPSED_CONVERSATION_LIST_WIDTH = 72;
const MIN_CHAT_WIDTH = 320;

function getMaxConversationListWidth(): number {
  if (typeof window === "undefined") return MAX_CONVERSATION_LIST_WIDTH;
  return Math.min(
    MAX_CONVERSATION_LIST_WIDTH,
    Math.max(MIN_CONVERSATION_LIST_WIDTH, window.innerWidth - MIN_CHAT_WIDTH),
  );
}

function clampConversationListWidth(width: number): number {
  return Math.min(
    Math.max(width, MIN_CONVERSATION_LIST_WIDTH),
    getMaxConversationListWidth(),
  );
}

export function DashboardClient({ initialConversations = [] }: DashboardClientProps): JSX.Element {
  const [conversations, setConversations] = useState<ConversationWithDetails[]>(() =>
    dedupeConversations(initialConversations),
  );
  const [isLoadingConversations, setIsLoadingConversations] = useState(
    () => initialConversations.length === 0,
  );
  const [conversationsError, setConversationsError] = useState<string | null>(null);
  const [reloadConversationsKey, setReloadConversationsKey] = useState(0);
  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);
  // Mobile visibility of the conversation list. On desktop the list is always
  // visible unless it is collapsed into the avatar rail.
  const [isConversationListOpen, setIsConversationListOpen] = useState(true);
  const [isConversationListCollapsed, setIsConversationListCollapsed] = useState(false);
  const [conversationListWidth, setConversationListWidth] = useState(
    DEFAULT_CONVERSATION_LIST_WIDTH,
  );
  const [isDashboardMenuOpen, setIsDashboardMenuOpen] = useState(false);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [currentUserId] = useState<number | null>(() => {
    try {
      return getCurrentUserId();
    } catch {
      return null;
    }
  });
  const [onlineUsers, setOnlineUsers] = useState<Set<number>>(new Set());
  const activeConversationIdRef = useRef<number | null>(null);
  const readingConversationIdRef = useRef<number | null>(null);
  const conversationsRef = useRef(conversations);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  const activeConversation = useMemo(
    () => conversations.find((c) => isSameId(c.id, activeConversationId)) || null,
    [conversations, activeConversationId],
  );

  const isOtherUserOnline = activeConversation
    ? activeConversation.participants.some(
        (p) => !isSameId(p.user.id, currentUserId) && onlineUsers.has(Number(p.user.id)),
      )
    : false;

  useEffect(() => {
    activeConversationIdRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    const handleWindowResize = (): void => {
      setConversationListWidth((current) => clampConversationListWidth(current));
    };
    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, []);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  useEffect(() => {
    if (!isDashboardMenuOpen) return undefined;

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setIsDashboardMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDashboardMenuOpen]);

  // Load conversations in the browser. Doing this in the Server Component
  // couples navigation to the API: a cold or slow backend can close the RSC
  // stream ("Connection closed.") before the page renders.
  useEffect(() => {
    let cancelled = false;

    const token = getAuthToken();
    if (!token) {
      window.location.replace("/login");
      return;
    }

    fetchConversations(token)
      .then((conversationsFromApi) => {
        if (cancelled) return;

        setConversationsError(null);

        // Merge instead of replacing so a `conversation:new` event that
        // arrives while this request is in flight is not lost.
        setConversations((previous) =>
          dedupeConversations([...conversationsFromApi, ...previous]),
        );
      })
      .catch((error: unknown) => {
        if (cancelled) return;

        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          clearAuthToken();
          window.location.replace("/login");
          return;
        }

        console.error("Failed to load conversations:", error);
        // Keep showing the existing list when a background refresh fails;
        // the full error state is only for when there is nothing to show.
        if (conversationsRef.current.length === 0) {
          setConversationsError("Could not load your conversations. The server may still be starting.");
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingConversations(false);
      });

    return () => {
      cancelled = true;
    };
  }, [reloadConversationsKey]);

  const handleRetryConversations = useCallback((): void => {
    setIsLoadingConversations(true);
    setConversationsError(null);
    setReloadConversationsKey((key) => key + 1);
  }, []);

  useEffect(() => {
    if (currentUserId === null) return;

    try {
      connectSocket();
    } catch (error) {
      console.error("Failed to connect socket:", error);
      return;
    }

    const unsubscribeUpdate = onConversationUpdate(async (event) => {
      setConversations((prev) => {
        const idx = prev.findIndex((c) => isSameId(c.id, event.conversationId));
        if (idx === -1) return prev;

        const updated = [...prev];
        const conversation = { ...updated[idx]! };
        conversation.last_message = event.lastMessage
          ? {
              content: event.lastMessage.content,
              created_at: event.lastMessage.created_at,
              sender_id: event.lastMessage.sender_id,
            }
          : null;

        const isSelf = isSameId(event.lastMessage?.sender_id, currentUserId);
        const isReading =
          isSameId(event.conversationId, activeConversationIdRef.current) &&
          isSameId(event.conversationId, readingConversationIdRef.current);
        if (event.incrementUnread !== false && !isSelf && !isReading) {
          conversation.unread_count = (conversation.unread_count ?? 0) + 1;
        }

        updated.splice(idx, 1);
        return [conversation, ...updated];
      });

      if (!conversationsRef.current.some((c) => isSameId(c.id, event.conversationId))) {
        try {
          const token = getAuthToken();
          if (!token) return;
          const newConversation = await fetchConversation(event.conversationId, token);
          if (!newConversation) return;
          setConversations((current) => upsertConversation(current, newConversation));
        } catch (err) {
          console.error("Failed to fetch new conversation:", err);
        }
      }
    });

    const unsubscribeNew = onNewConversation((newConversation) => {
      setConversations((prev) => upsertConversation(prev, newConversation));
    });

    const unsubscribeDetails = onConversationDetails((conversation) => {
      setConversations((prev) => upsertConversation(prev, conversation));
    });

    const unsubscribeRemoved = onConversationRemoved((event) => {
      setConversations((prev) =>
        prev.filter((conversation) => !isSameId(conversation.id, event.conversationId)),
      );
      if (isSameId(activeConversationIdRef.current, event.conversationId)) {
        setActiveConversationId(null);
        setIsConversationListOpen(true);
      }
      if (isSameId(readingConversationIdRef.current, event.conversationId)) {
        readingConversationIdRef.current = null;
      }
    });

    const unsubscribeRead = onMessagesRead((event) => {
      setConversations((prev) => applyReadReceipt(prev, event, currentUserId));
    });

    const unsubscribeList = onPresenceList((event) => {
      setOnlineUsers(new Set(event.onlineUserIds));
    });

    const unsubscribeOnline = onPresenceOnline((event) => {
      setOnlineUsers((prev) => new Set(prev).add(event.userId));
    });

    const unsubscribeOffline = onPresenceOffline((event) => {
      setOnlineUsers((prev) => {
        const next = new Set(prev);
        next.delete(event.userId);
        return next;
      });
    });

    const unsubscribeReconnect = onSocketReconnect(() => {
      // Previews and unread counts may have changed while offline.
      setReloadConversationsKey((key) => key + 1);
    });

    return () => {
      unsubscribeUpdate();
      unsubscribeNew();
      unsubscribeDetails();
      unsubscribeRemoved();
      unsubscribeRead();
      unsubscribeList();
      unsubscribeOnline();
      unsubscribeOffline();
      unsubscribeReconnect();
    };
  }, [currentUserId]);

  const handleConversationSelect = useCallback((conversationId: number): void => {
    setActiveConversationId(conversationId);
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 767px)").matches
    ) {
      setIsConversationListOpen(false);
    }
  }, []);

  const handleCloseConversation = useCallback((): void => {
    setActiveConversationId(null);
    setIsConversationListOpen(true);
  }, []);

  const handleToggleDashboardMenu = useCallback((): void => {
    setIsDashboardMenuOpen((open) => !open);
  }, []);

  const handleCloseDashboardMenu = useCallback((): void => {
    setIsDashboardMenuOpen(false);
  }, []);

  const handleOpenCreateGroup = useCallback((): void => {
    setIsDashboardMenuOpen(false);
    setIsCreateGroupOpen(true);
  }, []);

  const handleCloseCreateGroup = useCallback((): void => {
    setIsCreateGroupOpen(false);
  }, []);

  const handleOpenSettings = useCallback((): void => {
    setIsDashboardMenuOpen(false);
    setIsSettingsOpen(true);
  }, []);

  const handleCloseSettings = useCallback((): void => {
    setIsSettingsOpen(false);
  }, []);

  const handleLogout = useCallback((): void => {
    setIsDashboardMenuOpen(false);
    disconnectSocket();
    clearAuthToken();
    // A hard navigation drops all client state (socket, cached conversations)
    // and lets the middleware see the cleared cookie.
    window.location.assign("/login");
  }, []);

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return;
      event.preventDefault();
      resizeCleanupRef.current?.();

      const startX = event.clientX;
      const startWidth = isConversationListCollapsed
        ? COLLAPSED_CONVERSATION_LIST_WIDTH
        : conversationListWidth;
      const previousCursor = document.body.style.cursor;
      const previousUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const handleMove = (moveEvent: PointerEvent): void => {
        const rawWidth = startWidth + (moveEvent.clientX - startX);
        if (rawWidth < MIN_CONVERSATION_LIST_WIDTH) {
          setIsConversationListCollapsed(true);
          return;
        }
        setIsConversationListCollapsed(false);
        setConversationListWidth(clampConversationListWidth(rawWidth));
      };

      const cleanup = (): void => {
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousUserSelect;
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", cleanup);
        window.removeEventListener("pointercancel", cleanup);
        if (resizeCleanupRef.current === cleanup) {
          resizeCleanupRef.current = null;
        }
      };

      resizeCleanupRef.current = cleanup;
      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", cleanup);
      window.addEventListener("pointercancel", cleanup);
    },
    [conversationListWidth, isConversationListCollapsed],
  );

  const handleResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>): void => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();

      if (isConversationListCollapsed) {
        if (event.key === "ArrowRight") {
          setIsConversationListCollapsed(false);
          setConversationListWidth(clampConversationListWidth(MIN_CONVERSATION_LIST_WIDTH));
        }
        return;
      }

      if (event.key === "ArrowLeft") {
        const nextWidth = conversationListWidth - 20;
        if (nextWidth < MIN_CONVERSATION_LIST_WIDTH) {
          setIsConversationListCollapsed(true);
        } else {
          setConversationListWidth(nextWidth);
        }
        return;
      }

      setConversationListWidth((current) =>
        clampConversationListWidth(current + 20),
      );
    },
    [conversationListWidth, isConversationListCollapsed],
  );

  const handleConversationRead = useCallback(
    (conversationId: number, upToMessageId: number): void => {
      setConversations((prev) =>
        prev.map((c) => {
          if (!isSameId(c.id, conversationId)) return c;
          const cursor = Math.max(
            Number(c.viewer.last_read_message_id) || 0,
            upToMessageId,
          );
          return {
            ...c,
            unread_count: 0,
            viewer: { ...c.viewer, last_read_message_id: cursor },
            viewer_last_read_message_id: cursor,
          };
        }),
      );
    },
    [],
  );

  const handleConversationUpdated = useCallback(
    (updated: ConversationWithDetails): void => {
      setConversations((prev) => upsertConversation(prev, updated));
    },
    [],
  );

  const handleConversationRemoved = useCallback((conversationId: number): void => {
    setConversations((prev) =>
      prev.filter((conversation) => !isSameId(conversation.id, conversationId)),
    );
    if (isSameId(activeConversationIdRef.current, conversationId)) {
      setActiveConversationId(null);
      setIsConversationListOpen(true);
    }
    if (isSameId(readingConversationIdRef.current, conversationId)) {
      readingConversationIdRef.current = null;
    }
  }, []);

  const handleReadingChange = useCallback((conversationId: number, reading: boolean): void => {
    if (reading) {
      readingConversationIdRef.current = conversationId;
    } else if (
      readingConversationIdRef.current !== null &&
      isSameId(readingConversationIdRef.current, conversationId)
    ) {
      readingConversationIdRef.current = null;
    }
  }, []);

  const handleConversationCreated = useCallback((newConversation: ConversationWithDetails): void => {
    // The creator also receives `conversation:new` over the socket and an
    // existing DM is returned as-is, so upsert keeps exactly one row per chat.
    setActiveConversationId(survivingConversationId(conversationsRef.current, newConversation));
    setConversations((prev) => upsertConversation(prev, newConversation));
  }, []);

  return (
    <div className="relative flex min-h-screen bg-black text-white">
      <DashboardSidebar
        isOpen={isDashboardMenuOpen}
        onToggle={handleToggleDashboardMenu}
        onClose={handleCloseDashboardMenu}
        onOpenCreateGroup={handleOpenCreateGroup}
        onOpenSettings={handleOpenSettings}
        onLogout={handleLogout}
      />
      {isConversationListOpen && activeConversationId !== null && (
        <button
          type="button"
          aria-label="Close conversation list"
          className="fixed inset-0 z-30 bg-black/60 md:hidden"
          onClick={() => setIsConversationListOpen(false)}
        />
      )}
      <ConversationList
        conversations={conversations}
        activeConversationId={activeConversationId}
        onConversationSelect={handleConversationSelect}
        onConversationCreated={handleConversationCreated}
        onConversationRemoved={handleConversationRemoved}
        onlineUsers={onlineUsers}
        isOpen={isConversationListOpen}
        width={conversationListWidth}
        isCollapsed={isConversationListCollapsed}
        isLoading={isLoadingConversations}
        loadError={conversationsError}
        onRetryLoad={handleRetryConversations}
      />
      {isConversationListCollapsed && (
        <ConversationRail
          conversations={conversations}
          activeConversationId={activeConversationId}
          onConversationSelect={handleConversationSelect}
          onlineUsers={onlineUsers}
        />
      )}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize conversations"
        aria-valuemin={COLLAPSED_CONVERSATION_LIST_WIDTH}
        aria-valuemax={MAX_CONVERSATION_LIST_WIDTH}
        aria-valuenow={
          isConversationListCollapsed
            ? COLLAPSED_CONVERSATION_LIST_WIDTH
            : conversationListWidth
        }
        tabIndex={0}
        title="Drag to resize conversations"
        onPointerDown={handleResizePointerDown}
        onKeyDown={handleResizeKeyDown}
        className="group relative hidden w-2 shrink-0 cursor-col-resize touch-none select-none outline-none md:block"
      >
        <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-slate-800 transition-colors group-hover:bg-blue-500 group-focus-visible:bg-blue-500" />
      </div>
      <ProfileSettingsDialog open={isSettingsOpen} onClose={handleCloseSettings} />
      <CreateGroupDialog
        open={isCreateGroupOpen}
        onClose={handleCloseCreateGroup}
        onCreated={handleConversationCreated}
      />
      <ChatWindow
        key={activeConversationId || "empty-chat"}
        conversation={activeConversation}
        onClose={handleCloseConversation}
        isOtherUserOnline={isOtherUserOnline}
        onlineUsers={onlineUsers}
        onConversationRead={handleConversationRead}
        onConversationUpdated={handleConversationUpdated}
        onConversationRemoved={handleConversationRemoved}
        onReadingChange={handleReadingChange}
      />
    </div>
  );
}
