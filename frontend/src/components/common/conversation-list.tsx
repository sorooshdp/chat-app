"use client";

import { JSX, useState, useEffect, useCallback, useRef } from "react";
import { Search, Menu, Plus, LogOut, Loader2, RefreshCw, Settings, Users, X } from "lucide-react";
import type { ConversationWithDetails, UserProfile } from "@/lib/types/api";
import { ConversationItem } from "./conversation-item";
import { UserSearchItem } from "./user-search-item";
import { CreateGroupDialog } from "./create-group-dialog";
import { getAuthToken, clearAuthToken } from "@/lib/utils/auth";
import { getDisplayName, isSameId } from "@/lib/utils/conversation";
import { searchUsers, createConversation, deleteConversation } from "@/lib/utils/api";
import { disconnectSocket } from "@/lib/socket";

interface ConversationListProps {
  conversations: ConversationWithDetails[];
  activeConversationId: number | null;
  onConversationSelect: (conversationId: number) => void;
  onConversationCreated: (conversation: ConversationWithDetails) => void;
  onConversationRemoved: (conversationId: number) => void;
  onlineUsers: Set<number>;
  isOpen: boolean;
  onToggleSidebar: () => void;
  onOpenSettings?: () => void;
  isLoading?: boolean;
  loadError?: string | null;
  onRetryLoad?: () => void;
}

export function ConversationList({
  conversations,
  activeConversationId,
  onConversationSelect,
  onConversationCreated,
  onConversationRemoved,
  onlineUsers,
  isOpen,
  onToggleSidebar,
  onOpenSettings,
  isLoading = false,
  loadError = null,
  onRetryLoad,
}: ConversationListProps): JSX.Element {
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [searchMode, setSearchMode] = useState<"conversations" | "users">("conversations");
  const [userResults, setUserResults] = useState<UserProfile[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [isCreatingConversation, setIsCreatingConversation] = useState<boolean>(false);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState<boolean>(false);
  const [deletingConversationId, setDeletingConversationId] = useState<number | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // State updates are async, so a double click can fire two create requests
  // before the button is disabled. The ref blocks the second one immediately.
  const creatingConversationRef = useRef<boolean>(false);
  const deletingConversationRef = useRef<boolean>(false);

  const filteredConversations = conversations.filter((conv) => {
    const displayName = getDisplayName(conv);
    const query = searchQuery.toLowerCase();

    return displayName.toLowerCase().includes(query);
  });

  const debouncedUserSearch = useCallback(
    async (query: string) => {
      if (searchMode !== "users" || query.trim().length < 2) {
        setUserResults([]);
        return;
      }

      setIsSearching(true);
      try {
        const token = getAuthToken();

        if (!token) {
          console.error("No auth token found")
          setUserResults([]);
          return;
        }

        const results = await searchUsers(query, token);
        setUserResults(results);
      } catch (error) {
        console.error("User search error:", error);
        setUserResults([]);
      } finally {
        setIsSearching(false);
      }
    },
    [searchMode]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      debouncedUserSearch(searchQuery);
    }, 300);

    return () => clearTimeout(timer);
  }, [searchQuery, debouncedUserSearch]);

  const handleUserSelect = useCallback(
    async (user: UserProfile): Promise<void> => {
      if (creatingConversationRef.current) return;
      creatingConversationRef.current = true;
      setIsCreatingConversation(true);
      try {
        const token = getAuthToken();

        if (!token) {
          alert("Authentication error. Please log in again.")
          window.location.assign("/login");
          return;
        }
        
        const response = await createConversation(user.id, token);

        if (response.conversation) {
          onConversationCreated(response.conversation);
        }

        setSearchMode("conversations");
        setSearchQuery("");
        setUserResults([]);
      } catch (error) {
        console.error("Error creating conversation:", error);
        alert("Failed to start conversation. Please try again.");
      } finally {
        creatingConversationRef.current = false;
        setIsCreatingConversation(false);
      }
    },
    [onConversationCreated]
  );

  const handleGroupCreated = useCallback(
    (conversation: ConversationWithDetails): void => {
      onConversationCreated(conversation);
      setSearchMode("conversations");
      setSearchQuery("");
      setUserResults([]);
    },
    [onConversationCreated],
  );

  const handleDeleteConversation = useCallback(
    async (conversation: ConversationWithDetails): Promise<void> => {
      if (deletingConversationRef.current) return;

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
      setDeletingConversationId(conversation.id);
      setDeleteError(null);
      try {
        await deleteConversation(conversation.id, token);
        onConversationRemoved(conversation.id);
      } catch (error) {
        console.error("Error deleting conversation:", error);
        setDeleteError(
          error instanceof Error ? error.message : "Failed to delete conversation",
        );
      } finally {
        deletingConversationRef.current = false;
        setDeletingConversationId(null);
      }
    },
    [onConversationRemoved],
  );

  const showingConversations = searchMode === "conversations";
  const showingUsers = searchMode === "users";

  const handleLogout = (): void => {
    disconnectSocket();
    clearAuthToken();
    // A hard navigation drops all client state (socket, cached conversations)
    // and lets the middleware see the cleared cookie.
    window.location.assign("/login");
  };

  return (
    <aside
      id="conversation-sidebar"
      aria-label="Conversations"
      aria-hidden={!isOpen}
      inert={!isOpen}
      className={`fixed inset-y-0 left-0 z-40 flex w-full flex-col border-r border-slate-800 bg-slate-900 transition-transform duration-300 ease-in-out md:static md:z-auto md:w-80 md:min-w-65 md:max-w-xs md:shrink-0 ${
        isOpen ? "translate-x-0" : "-translate-x-full md:hidden"
      }`}
    >
      <div className="absolute top-4 left-4 right-4 z-20 flex items-center justify-between">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Close Menu"
          aria-controls="conversation-sidebar"
          aria-expanded={true}
          title="Close sidebar"
          className="p-2 rounded-md hover:bg-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
        >
          <Menu className="w-6 h-6 text-blue-400" />
        </button>
        <div className="flex items-center gap-1">
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Open settings"
              className="p-2 rounded-md hover:bg-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-600 transition-colors"
              title="Settings"
            >
              <Settings className="w-5 h-5 text-slate-300" />
            </button>
          )}
          <button
            onClick={handleLogout}
            aria-label="Log out"
            className="p-2 rounded-md hover:bg-red-900/50 focus:outline-none focus:ring-2 focus:ring-red-600 transition-colors"
            title="Log out"
          >
            <LogOut className="w-5 h-5 text-red-400" />
          </button>
        </div>
      </div>

      <div className="p-4 pt-16 bg-slate-900 space-y-3">
        <div className="flex gap-2">
          <button
            onClick={() => setSearchMode("conversations")}
            disabled={isCreatingConversation}
            className={`flex-1 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 ${
              searchMode === "conversations"
                ? "bg-blue-600 text-white"
                : "bg-slate-800 text-slate-400 hover:bg-slate-700"
            }`}
          >
            Chats
          </button>
          <button
            onClick={() => setSearchMode("users")}
            disabled={isCreatingConversation}
            className={`flex-1 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 ${
              searchMode === "users" ? "bg-blue-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"
            }`}
          >
            <Plus className="w-4 h-4 inline mr-1" />
            New
          </button>
        </div>

        <label htmlFor="chat-search" className="sr-only">
          {showingConversations ? "Search conversations" : "Search users"}
        </label>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            id="chat-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={showingConversations ? "Search chats" : "Search users"}
            className="w-full rounded-xl py-2 pl-10 pr-4 bg-slate-800 text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            autoComplete="off"
            disabled={isCreatingConversation}
          />
        </div>

        <button
          type="button"
          onClick={() => setIsCreateGroupOpen(true)}
          disabled={isCreatingConversation}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 px-3 py-2 text-sm font-medium text-slate-300 transition hover:border-blue-600 hover:bg-blue-900/30 hover:text-white disabled:opacity-50"
        >
          <Users className="h-4 w-4 text-blue-400" />
          New group
        </button>
      </div>

      {isCreatingConversation && (
        <div className="px-4 py-2 bg-blue-900/30 border-b border-blue-800">
          <p className="text-sm text-blue-300 text-center">Creating conversation...</p>
        </div>
      )}

      {deleteError && (
        <div
          role="alert"
          className="mx-4 mb-2 flex items-start justify-between gap-2 rounded-lg border border-red-900 bg-red-900/20 px-3 py-2 text-xs text-red-300"
        >
          <span>{deleteError}</span>
          <button
            type="button"
            onClick={() => setDeleteError(null)}
            aria-label="Dismiss delete error"
            className="shrink-0 rounded p-0.5 hover:bg-red-900/50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto">
        {showingConversations && (
          <>
            {isLoading ? (
              <div className="flex flex-col items-center justify-center h-full px-4 text-center">
                <Loader2 className="w-6 h-6 text-blue-400 animate-spin mb-3" />
                <p className="text-slate-400 text-sm">Loading conversations...</p>
              </div>
            ) : loadError ? (
              <div className="flex flex-col items-center justify-center h-full px-4 text-center">
                <p className="text-slate-300 text-sm mb-3">{loadError}</p>
                {onRetryLoad && (
                  <button
                    onClick={onRetryLoad}
                    className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Try again
                  </button>
                )}
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full px-4 text-center">
                <p className="text-slate-400 text-sm">
                  {searchQuery ? "No conversations found" : "No conversations yet"}
                </p>
              </div>
            ) : (
              <ul className="px-2">
                {filteredConversations.map((conversation) => {
                  const isGroup = conversation.type === "group";
                  const otherUserId = isGroup ? null : conversation.participants[0]?.user.id;
                  const isOnline = otherUserId != null ? onlineUsers.has(Number(otherUserId)) : false;

                  return (
                    <ConversationItem
                      key={conversation.id}
                      conversation={conversation}
                      isActive={isSameId(conversation.id, activeConversationId)}
                      onSelect={() => onConversationSelect(conversation.id)}
                      onDelete={
                        !isGroup || conversation.viewer.role === "owner"
                          ? handleDeleteConversation
                          : undefined
                      }
                      isDeleting={
                        deletingConversationId !== null &&
                        isSameId(deletingConversationId, conversation.id)
                      }
                      isOnline={isOnline}
                    />
                  );
                })}
              </ul>
            )}
          </>
        )}
        {showingUsers && (
          <>
            {isSearching ? (
              <div className="px-2 space-y-2">
                {[...Array(4)].map((_, i) => (
                  <div key={i} className="flex items-center gap-3 p-3 rounded-xl bg-slate-800/50 animate-pulse">
                    <div className="w-10 h-10 rounded-full bg-slate-700"></div>
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-24 bg-slate-700 rounded"></div>
                      <div className="h-3 w-32 bg-slate-700/70 rounded"></div>
                    </div>
                  </div>
                ))}
              </div>
            ) : userResults.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full px-4 text-center">
                <p className="text-slate-400 text-sm">
                  {searchQuery.length < 2 ? "Type at least 2 characters to search" : "No users found"}
                </p>
              </div>
            ) : (
              <ul className="px-2">
                {userResults.map((user) => (
                  <UserSearchItem
                    key={user.id}
                    user={user}
                    onSelect={handleUserSelect}
                    disabled={isCreatingConversation}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </nav>

      <CreateGroupDialog
        open={isCreateGroupOpen}
        onClose={() => setIsCreateGroupOpen(false)}
        onCreated={handleGroupCreated}
      />
    </aside>
  );
}
