"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent, JSX } from "react";
import Image from "next/image";
import { Loader2, LogOut, Search, Trash2, UserPlus, Users, X } from "lucide-react";
import type {
  ConversationParticipantWithUser,
  ConversationWithDetails,
  UserProfile,
} from "@/lib/types/api";
import { getAuthToken } from "@/lib/utils/auth";
import {
  addConversationParticipants,
  deleteConversation,
  removeConversationParticipant,
  renameConversation,
  searchUsers,
} from "@/lib/utils/api";

const GROUP_NAME_MAX_LENGTH = 80;

interface GroupInfoPanelProps {
  conversation: ConversationWithDetails;
  onClose: () => void;
  onConversationUpdated: (conversation: ConversationWithDetails) => void;
  onConversationRemoved: (conversationId: number) => void;
}

export function GroupInfoPanel({
  conversation,
  onClose,
  onConversationUpdated,
  onConversationRemoved,
}: GroupInfoPanelProps): JSX.Element {
  const isOwner = conversation.viewer.role === "owner";
  const [renameValue, setRenameValue] = useState(conversation.name ?? "");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<UserProfile[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const members = useMemo(
    () => [
      { ...conversation.viewer, isViewer: true },
      ...conversation.participants.map((participant) => ({
        ...participant,
        isViewer: false,
      })),
    ],
    [conversation.participants, conversation.viewer],
  );

  const memberIds = useMemo(
    () => new Set(members.map((member) => Number(member.user.id))),
    [members],
  );

  const handleQueryChange = (value: string): void => {
    setQuery(value);
    if (value.trim().length < 2) {
      setResults([]);
      setIsSearching(false);
    } else {
      setIsSearching(true);
    }
  };

  useEffect(() => {
    if (!isOwner) return undefined;

    const trimmed = query.trim();
    if (trimmed.length < 2) return undefined;

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const token = getAuthToken();
        if (!token) return;
        const found = await searchUsers(trimmed, token);
        if (!cancelled) setResults(found);
      } catch (searchError) {
        console.error("Group member search error:", searchError);
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setIsSearching(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, isOwner]);

  const addableResults = useMemo(
    () => results.filter((user) => !memberIds.has(Number(user.id))),
    [results, memberIds],
  );

  const handleRename = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (isBusy || !isOwner) return;

    const trimmed = renameValue.trim();
    if (!trimmed) {
      setError("Group name is required");
      return;
    }
    if (trimmed.length > GROUP_NAME_MAX_LENGTH) {
      setError(`Group name must be at most ${GROUP_NAME_MAX_LENGTH} characters`);
      return;
    }
    if (trimmed === (conversation.name ?? "")) return;

    const token = getAuthToken();
    if (!token) {
      setError("Authentication error. Please log in again.");
      return;
    }

    setIsBusy(true);
    setError(null);
    try {
      const updated = await renameConversation(conversation.id, trimmed, token);
      setRenameValue(updated.name ?? trimmed);
      onConversationUpdated(updated);
    } catch (renameError) {
      console.error("Error renaming group:", renameError);
      setError(renameError instanceof Error ? renameError.message : "Failed to rename group");
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddMember = async (user: UserProfile): Promise<void> => {
    if (isBusy || !isOwner) return;
    const token = getAuthToken();
    if (!token) {
      setError("Authentication error. Please log in again.");
      return;
    }

    setIsBusy(true);
    setError(null);
    try {
      const updated = await addConversationParticipants(conversation.id, [user.id], token);
      onConversationUpdated(updated);
      setQuery("");
      setResults([]);
      setIsSearching(false);
    } catch (addError) {
      console.error("Error adding group member:", addError);
      setError(addError instanceof Error ? addError.message : "Failed to add member");
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemoveMember = async (
    user: ConversationParticipantWithUser["user"],
  ): Promise<void> => {
    if (isBusy || !isOwner) return;
    const token = getAuthToken();
    if (!token) {
      setError("Authentication error. Please log in again.");
      return;
    }

    setIsBusy(true);
    setError(null);
    try {
      const updated = await removeConversationParticipant(conversation.id, user.id, token);
      if (updated) onConversationUpdated(updated);
    } catch (removeError) {
      console.error("Error removing group member:", removeError);
      setError(removeError instanceof Error ? removeError.message : "Failed to remove member");
    } finally {
      setIsBusy(false);
    }
  };

  const handleLeave = async (): Promise<void> => {
    if (isBusy) return;
    if (!window.confirm("Leave this group?")) return;

    const token = getAuthToken();
    if (!token) {
      setError("Authentication error. Please log in again.");
      return;
    }

    setIsBusy(true);
    setError(null);
    try {
      await removeConversationParticipant(
        conversation.id,
        conversation.viewer.user.id,
        token,
      );
      onConversationRemoved(conversation.id);
      onClose();
    } catch (leaveError) {
      console.error("Error leaving group:", leaveError);
      setError(leaveError instanceof Error ? leaveError.message : "Failed to leave group");
    } finally {
      setIsBusy(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (isBusy || !isOwner) return;
    if (!window.confirm("Delete this group for everyone? This cannot be undone.")) return;

    const token = getAuthToken();
    if (!token) {
      setError("Authentication error. Please log in again.");
      return;
    }

    setIsBusy(true);
    setError(null);
    try {
      await deleteConversation(conversation.id, token);
      onConversationRemoved(conversation.id);
      onClose();
    } catch (deleteError) {
      console.error("Error deleting group:", deleteError);
      setError(deleteError instanceof Error ? deleteError.message : "Failed to delete group");
    } finally {
      setIsBusy(false);
    }
  };

  const displayName = conversation.name ?? "Group";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Group info"
        className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Users className="h-5 w-5 shrink-0 text-blue-400" />
            <h2 className="truncate font-semibold text-white">{displayName}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close group info"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          {isOwner && (
            <section aria-label="Rename group">
              <form onSubmit={handleRename} className="flex gap-2">
                <input
                  type="text"
                  value={renameValue}
                  onChange={(event) => {
                    setRenameValue(event.target.value);
                    setError(null);
                  }}
                  maxLength={GROUP_NAME_MAX_LENGTH}
                  aria-label="Group name"
                  disabled={isBusy}
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={isBusy || renameValue.trim() === (conversation.name ?? "")}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Rename
                </button>
              </form>
            </section>
          )}

          <section aria-label="Members">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
              Members ({members.length})
            </h3>
            <ul className="space-y-1">
              {members.map((member) => {
                const label = member.isViewer
                  ? "You"
                  : member.user.name || "Unknown";
                const canRemove = isOwner && !member.isViewer && member.role !== "owner";

                return (
                  <li
                    key={member.user.id}
                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-800/60"
                  >
                    <div className="relative h-8 w-8 shrink-0">
                      {member.user.avatar_url ? (
                        <Image
                          src={member.user.avatar_url}
                          alt={label}
                          fill
                          sizes="32px"
                          className="rounded-full border border-blue-700 object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center rounded-full bg-slate-700 text-xs font-semibold text-white">
                          {label.charAt(0).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <span className="min-w-0 flex-1 truncate text-sm text-white">{label}</span>
                    {member.role === "owner" && (
                      <span className="rounded-full bg-blue-900/60 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-blue-200">
                        Owner
                      </span>
                    )}
                    {canRemove && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveMember(member.user)}
                        disabled={isBusy}
                        aria-label={`Remove ${member.user.name || "member"}`}
                        title="Remove member"
                        className="rounded-md p-1 text-slate-400 transition hover:bg-red-900/40 hover:text-red-300 disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {isOwner && (
            <section aria-label="Add members">
              <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <UserPlus className="h-3.5 w-3.5" />
                Add members
              </h3>
              <div className="relative mb-2">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(event) => handleQueryChange(event.target.value)}
                  placeholder="Search users"
                  aria-label="Search users to add"
                  autoComplete="off"
                  disabled={isBusy}
                  className="w-full rounded-xl border border-slate-700 bg-slate-800 py-2 pl-9 pr-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
                />
              </div>
              {query.trim().length >= 2 && (
                <div className="rounded-lg border border-slate-800">
                  {isSearching ? (
                    <div className="flex items-center justify-center gap-2 py-3 text-xs text-slate-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Searching...
                    </div>
                  ) : addableResults.length === 0 ? (
                    <p className="py-3 text-center text-xs text-slate-400">
                      No users available to add
                    </p>
                  ) : (
                    <ul>
                      {addableResults.map((user) => {
                        const label = user.name || user.email;
                        return (
                          <li key={user.id}>
                            <button
                              type="button"
                              onClick={() => void handleAddMember(user)}
                              disabled={isBusy}
                              aria-label={`Add ${label}`}
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm text-white transition hover:bg-slate-800 disabled:opacity-50"
                            >
                              <span className="truncate">{label}</span>
                              <span className="shrink-0 text-xs text-blue-400">Add</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </section>
          )}

          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}

          <section className="space-y-2 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={() => void handleLeave()}
              disabled={isBusy}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-sm text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" />
              Leave group
            </button>
            {isOwner && (
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={isBusy}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-red-900/40 px-3 py-2 text-sm text-red-200 transition hover:bg-red-900/70 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
                Delete group
              </button>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
