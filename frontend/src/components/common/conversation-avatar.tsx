"use client";

import type { JSX } from "react";
import Image from "next/image";
import { Users } from "lucide-react";
import type { ConversationWithDetails } from "@/lib/types/api";
import { getDisplayName } from "@/lib/utils/conversation";

interface ConversationAvatarProps {
  conversation: ConversationWithDetails;
  isOnline?: boolean;
}

/** Circular avatar for a DM or a group, with an optional DM presence dot. */
export function ConversationAvatar({
  conversation,
  isOnline = false,
}: ConversationAvatarProps): JSX.Element {
  const isGroup = conversation.type === "group";
  const displayName = getDisplayName(conversation);
  const avatarUrl = isGroup ? null : conversation.participants[0]?.user.avatar_url;

  return (
    <div className="relative h-10 w-10 shrink-0">
      {isGroup ? (
        <div className="flex h-full w-full items-center justify-center rounded-full border-2 border-blue-700 bg-slate-700">
          <Users className="h-5 w-5 text-blue-300" />
        </div>
      ) : avatarUrl ? (
        <Image
          src={avatarUrl}
          alt={displayName}
          fill
          sizes="40px"
          className="rounded-full border-2 border-blue-700 object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center rounded-full border-2 border-blue-700 bg-slate-700">
          <span className="text-sm font-semibold text-white">
            {displayName.charAt(0).toUpperCase()}
          </span>
        </div>
      )}
      {!isGroup && (
        <span
          className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-slate-900 ${
            isOnline ? "bg-green-500" : "bg-slate-500"
          }`}
          title={isOnline ? "Online" : "Offline"}
        />
      )}
    </div>
  );
}
