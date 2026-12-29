"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import type { JSX } from "react";
import { Menu } from "lucide-react";
import { ConversationList } from "@/components/common/conversation-list";
import { ChatWindow } from "@/components/common/chat-window";
import { ProfileSettingsDialog } from "@/components/common/profile-settings-dialog";
import type { ConversationWithDetails } from "@/lib/types/api";
import {
  connectSocket,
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
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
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
        setIsSidebarOpen(true);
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
      setIsSidebarOpen(false);
    }
  }, []);

  const handleCloseConversation = useCallback((): void => {
    setActiveConversationId(null);
    setIsSidebarOpen(true);
  }, []);

  const handleOpenSidebar = useCallback((): void => {
    setIsSidebarOpen(true);
  }, []);

  const handleOpenSettings = useCallback((): void => {
    setIsSettingsOpen(true);
  }, []);

  const handleCloseSettings = useCallback((): void => {
    setIsSettingsOpen(false);
  }, []);

  const handleToggleSidebar = useCallback((): void => {
    setIsSidebarOpen((open) => !open);
  }, []);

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
      setIsSidebarOpen(true);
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
      {isSidebarOpen && activeConversationId !== null && (
        <button
          type="button"
          aria-label="Close sidebar"
          className="fixed inset-0 z-30 bg-black/60 md:hidden"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}
      <ConversationList
        conversations={conversations}
        activeConversationId={activeConversationId}
        onConversationSelect={handleConversationSelect}
        onConversationCreated={handleConversationCreated}
        onConversationRemoved={handleConversationRemoved}
        onlineUsers={onlineUsers}
        isOpen={isSidebarOpen}
        onToggleSidebar={handleToggleSidebar}
        onOpenSettings={handleOpenSettings}
        isLoading={isLoadingConversations}
        loadError={conversationsError}
        onRetryLoad={handleRetryConversations}
      />
      {!isSidebarOpen && activeConversationId === null && (
        <button
          type="button"
          onClick={handleOpenSidebar}
          aria-label="Open Menu"
          aria-controls="conversation-sidebar"
          aria-expanded={false}
          title="Open sidebar"
          className="fixed left-4 top-4 z-30 rounded-md p-2 text-blue-400 hover:bg-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
        >
          <Menu className="h-6 w-6" />
        </button>
      )}
      <ProfileSettingsDialog open={isSettingsOpen} onClose={handleCloseSettings} />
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
        isSidebarOpen={isSidebarOpen}
        onOpenSidebar={handleOpenSidebar}
      />
    </div>
  );
}
