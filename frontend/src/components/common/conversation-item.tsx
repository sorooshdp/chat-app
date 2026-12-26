"use client";

import Image from "next/image";
import { Loader2, Trash2, Users } from "lucide-react";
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
  onDelete?: ((conversation: ConversationWithDetails) => void) | undefined;
  isDeleting?: boolean;
  isOnline?: boolean;
}

export const ConversationItem = memo(function ConversationItem({
  conversation,
  isActive = false,
  onSelect,
  onDelete,
  isDeleting = false,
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
    <li
      className={`group flex items-center rounded-lg transition ${
        isActive ? "bg-blue-900" : "hover:bg-blue-900/50"
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center rounded-lg px-2 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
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
      {onDelete && (
        <button
          type="button"
          onClick={() => onDelete(conversation)}
          disabled={isDeleting}
          aria-label={
            isGroup
              ? `Delete group ${displayName}`
              : `Delete conversation with ${displayName}`
          }
          title={isGroup ? "Delete group" : "Delete conversation"}
          className="mr-1 shrink-0 rounded-md p-2 text-slate-500 transition hover:bg-red-900/50 hover:text-red-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-50"
        >
          {isDeleting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Trash2 className="h-4 w-4" />
          )}
        </button>
      )}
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
    prev.isOnline === next.isOnline &&
    prev.onSelect === next.onSelect &&
    prev.onDelete === next.onDelete &&
    prev.isDeleting === next.isDeleting
  );
}
