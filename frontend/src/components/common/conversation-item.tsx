"use client";

import Image from "next/image";
import { Users } from "lucide-react";
import type { ConversationWithDetails } from "@/lib/types/api";
import { JSX, memo } from "react";
import {
  getDisplayName,
  getLastMessageSenderLabel,
} from "@/lib/utils/conversation";
import { formatTimestamp } from "@/lib/utils/date";

interface ConversationItemProps {
  conversation: ConversationWithDetails;
  isActive?: boolean;
  onSelect?: () => void;
  isOnline?: boolean;
}

export const ConversationItem = memo(function ConversationItem({
  conversation,
  isActive = false,
  onSelect,
  isOnline = false,
}: ConversationItemProps): JSX.Element {
  const isGroup = conversation.type === "group";
  const displayName = getDisplayName(conversation);
  const avatarUrl = isGroup ? null : conversation.participants[0]?.user.avatar_url;

  const timestamp = conversation.last_message?.created_at
    ? formatTimestamp(conversation.last_message.created_at)
    : "";

  const content = conversation.last_message?.content;
  const contentPreview = content
    ? content.substring(0, 50) + (content.length > 50 ? "..." : "")
    : "";
  const lastMessagePreview = content
    ? isGroup
      ? `${getLastMessageSenderLabel(conversation) ?? "Unknown"}: ${contentPreview}`
      : contentPreview
    : "No messages yet";

  return (
    <li>
      <button
        onClick={onSelect}
        className={`w-full flex items-center py-3 px-2 rounded-lg transition group ${
          isActive ? "bg-blue-900" : "hover:bg-blue-900/50"
        }`}
        aria-label={isGroup ? `Open group ${displayName}` : `Open conversation with ${displayName}`}
      >
        <div className="relative w-10 h-10 mr-3 shrink-0">
          {isGroup ? (
            <div className="w-full h-full rounded-full bg-slate-700 border-2 border-blue-700 flex items-center justify-center">
              <Users className="w-5 h-5 text-blue-300" />
            </div>
          ) : avatarUrl ? (
            <Image
              src={avatarUrl}
              alt={displayName}
              fill
              sizes="40px"
              className="rounded-full object-cover border-2 border-blue-700"
            />
          ) : (
            <div className="w-full h-full rounded-full bg-slate-700 border-2 border-blue-700 flex items-center justify-center">
              <span className="text-sm font-semibold text-white">
                {displayName.charAt(0).toUpperCase()}
              </span>
            </div>
          )}
          {!isGroup && (
            <span
              className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-slate-900 ${
                isOnline ? "bg-green-500" : "bg-slate-500"
              }`}
              title={isOnline ? "Online" : "Offline"}
            />
          )}
        </div>

        <div className="flex-1 flex flex-col items-start min-w-0">
          <div className="w-full flex items-center justify-between mb-1">
            <span className="font-semibold text-white group-hover:text-blue-400 truncate">
              {displayName}
            </span>
            {conversation.unread_count > 0 && (
              <span className="ml-2 px-2 py-0.5 bg-blue-600 text-xs rounded-full shrink-0">
                {conversation.unread_count}
              </span>
            )}
          </div>
          <p className="text-slate-400 text-xs truncate w-full">{lastMessagePreview}</p>
        </div>

        {timestamp && <span className="text-xs text-blue-400 ml-2 shrink-0">{timestamp}</span>}
      </button>
    </li>
  );
}, areConversationPropsEqual);

function areConversationPropsEqual(
  prev: ConversationItemProps,
  next: ConversationItemProps
): boolean {
  // Conversation objects are replaced whenever name, participants, cursors or
  // preview change; reference equality covers all of those cheaply.
  return (
    prev.conversation === next.conversation &&
    prev.isActive === next.isActive &&
    prev.isOnline === next.isOnline
  );
}
