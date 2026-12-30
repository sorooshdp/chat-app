"use client";

import type { JSX } from "react";
import type { ConversationWithDetails } from "@/lib/types/api";
import { getDisplayName, isSameId } from "@/lib/utils/conversation";
import { ConversationAvatar } from "./conversation-avatar";

interface ConversationRailProps {
  conversations: ConversationWithDetails[];
  activeConversationId: number | null;
  onConversationSelect: (conversationId: number) => void;
  onlineUsers: Set<number>;
}

/**
 * Narrow desktop rail shown when the conversation list is collapsed. It keeps
 * one circular avatar per conversation so the user can switch chats without
 * reopening the full list.
 */
export function ConversationRail({
  conversations,
  activeConversationId,
  onConversationSelect,
  onlineUsers,
}: ConversationRailProps): JSX.Element {
  return (
    <nav
      aria-label="Conversations"
      className="hidden w-[72px] shrink-0 flex-col items-center gap-2 overflow-y-auto bg-slate-900 px-3 pb-3 pt-16 md:flex"
    >
      {conversations.map((conversation) => {
        const isGroup = conversation.type === "group";
        const displayName = getDisplayName(conversation);
        const otherUserId = isGroup ? null : conversation.participants[0]?.user.id;
        const isOnline = otherUserId != null ? onlineUsers.has(Number(otherUserId)) : false;
        const isActive = isSameId(conversation.id, activeConversationId);

        return (
          <button
            key={conversation.id}
            type="button"
            onClick={() => onConversationSelect(conversation.id)}
            aria-label={
              isGroup
                ? `Open group ${displayName}`
                : `Open conversation with ${displayName}`
            }
            aria-current={isActive ? "true" : undefined}
            title={
              conversation.unread_count > 0
                ? `${displayName} (${conversation.unread_count} unread)`
                : displayName
            }
            className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
              isActive ? "bg-blue-900 ring-2 ring-blue-500" : "hover:bg-slate-800"
            }`}
          >
            <ConversationAvatar conversation={conversation} isOnline={isOnline} />
            {conversation.unread_count > 0 && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] font-semibold text-white"
              >
                {conversation.unread_count > 99 ? "99+" : conversation.unread_count}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
