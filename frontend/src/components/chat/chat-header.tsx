"use client";

import type { JSX } from "react";
import Image from "next/image";
import { ArrowLeft, Info, Users } from "lucide-react";

interface ChatHeaderProps {
  displayName: string;
  avatarUrl: string | null;
  isOnline: boolean;
  isGroup?: boolean;
  /** e.g. "5 members · 2 online" for groups. */
  memberSummary?: string | null | undefined;
  onOpenInfo?: (() => void) | undefined;
  onBack: () => void;
}

export function ChatHeader({
  displayName,
  avatarUrl,
  isOnline,
  isGroup = false,
  memberSummary = null,
  onOpenInfo,
  onBack,
}: ChatHeaderProps): JSX.Element {
  const subtitle = isGroup ? (
    <span className="text-xs text-slate-400">{memberSummary ?? "Group chat"}</span>
  ) : (
    <span
      className={`text-xs flex items-center gap-1 ${
        isOnline ? "text-green-400" : "text-slate-400"
      }`}
    >
      <span
        className={`w-2 h-2 rounded-full ${isOnline ? "bg-green-500" : "bg-slate-500"}`}
      />
      {isOnline ? "Online" : "Offline"}
    </span>
  );

  const infoButton = isGroup && onOpenInfo && (
    <button
      type="button"
      onClick={onOpenInfo}
      className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
      aria-label="Group info"
      title="Group info"
    >
      <Info className="w-5 h-5" />
    </button>
  );

  return (
    <>
      <div className="md:hidden flex items-center p-4 border-b border-slate-800 bg-slate-900/90 backdrop-blur-md shrink-0">
        <button
          onClick={onBack}
          className="p-2 mr-3 rounded hover:bg-blue-800 text-slate-400 transition"
          aria-label="Back to contacts"
        >
          <ArrowLeft className="w-6 h-6" />
        </button>
        {isGroup && (
          <div className="w-8 h-8 rounded-full bg-slate-700 border-2 border-blue-700 flex items-center justify-center mr-2 shrink-0">
            <Users className="w-4 h-4 text-blue-300" />
          </div>
        )}
        <span className="font-semibold text-white text-lg truncate">{displayName}</span>
        <div className="ml-auto">{infoButton}</div>
      </div>

      <header className="hidden md:flex items-center p-4 border-b border-slate-800 bg-slate-900/90 backdrop-blur-md shrink-0">
        {isGroup ? (
          <div className="w-10 h-10 rounded-full bg-slate-700 border-2 border-blue-700 flex items-center justify-center mr-3 shrink-0">
            <Users className="w-5 h-5 text-blue-300" />
          </div>
        ) : avatarUrl ? (
          <Image
            src={avatarUrl}
            alt={displayName}
            width={40}
            height={40}
            className="rounded-full mr-3 border-2 border-blue-700"
          />
        ) : (
          <div className="w-10 h-10 rounded-full bg-slate-700 border-2 border-blue-700 flex items-center justify-center mr-3 shrink-0">
            <span className="text-sm font-semibold text-white">
              {displayName.charAt(0).toUpperCase()}
            </span>
          </div>
        )}
        <div className="flex flex-col flex-1 min-w-0">
          <span className="font-bold text-white text-lg truncate">{displayName}</span>
          {subtitle}
        </div>
        {infoButton}
      </header>
    </>
  );
}
