"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent, JSX } from "react";
import Image from "next/image";
import { Check, Loader2, Search, Users, X } from "lucide-react";
import type { ConversationWithDetails, UserProfile } from "@/lib/types/api";
import { getAuthToken } from "@/lib/utils/auth";
import { createGroupConversation, searchUsers } from "@/lib/utils/api";
import { isSameId } from "@/lib/utils/conversation";

const GROUP_NAME_MAX_LENGTH = 80;
const GROUP_MIN_OTHER_MEMBERS = 2;
const GROUP_MAX_MEMBERS = 50;

interface CreateGroupDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (conversation: ConversationWithDetails) => void;
}

export function CreateGroupDialog({
  open,
  onClose,
  onCreated,
}: CreateGroupDialogProps): JSX.Element | null {
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<UserProfile[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selected, setSelected] = useState<UserProfile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetForm = useCallback((): void => {
    setName("");
    setQuery("");
    setResults([]);
    setIsSearching(false);
    setSelected([]);
    setError(null);
    setIsSubmitting(false);
  }, []);

  const handleClose = useCallback((): void => {
    resetForm();
    onClose();
  }, [onClose, resetForm]);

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
    if (!open) return undefined;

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
  }, [query, open]);

  const isSelected = useCallback(
    (userId: number): boolean => selected.some((user) => isSameId(user.id, userId)),
    [selected],
  );

  const toggleUser = useCallback(
    (user: UserProfile): void => {
      setError(null);
      setSelected((prev) =>
        prev.some((selectedUser) => isSameId(selectedUser.id, user.id))
          ? prev.filter((selectedUser) => !isSameId(selectedUser.id, user.id))
          : [...prev, user],
      );
    },
    [],
  );

  const canSubmit = useMemo(() => {
    const length = name.trim().length;
    return (
      !isSubmitting &&
      length >= 1 &&
      length <= GROUP_NAME_MAX_LENGTH &&
      selected.length >= GROUP_MIN_OTHER_MEMBERS &&
      selected.length + 1 <= GROUP_MAX_MEMBERS
    );
  }, [isSubmitting, name, selected.length]);

  if (!open) return null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (isSubmitting) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Group name is required");
      return;
    }
    if (trimmedName.length > GROUP_NAME_MAX_LENGTH) {
      setError(`Group name must be at most ${GROUP_NAME_MAX_LENGTH} characters`);
      return;
    }
    if (selected.length < GROUP_MIN_OTHER_MEMBERS) {
      setError(`Select at least ${GROUP_MIN_OTHER_MEMBERS} other members`);
      return;
    }
    if (selected.length + 1 > GROUP_MAX_MEMBERS) {
      setError(`Groups can have at most ${GROUP_MAX_MEMBERS} members`);
      return;
    }

    const token = getAuthToken();
    if (!token) {
      setError("Authentication error. Please log in again.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const response = await createGroupConversation(
        trimmedName,
        selected.map((user) => user.id),
        token,
      );
      if (response.conversation) {
        onCreated(response.conversation);
      }
      handleClose();
    } catch (submitError) {
      console.error("Error creating group:", submitError);
      setError(
        submitError instanceof Error ? submitError.message : "Failed to create group",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Create group"
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-blue-400" />
            <h2 className="font-semibold text-white">Create group</h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            aria-label="Close create group dialog"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-3 border-b border-slate-800 p-4">
            <div>
              <label htmlFor="group-name" className="mb-1 block text-xs font-medium text-slate-300">
                Group name
              </label>
              <input
                id="group-name"
                type="text"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError(null);
                }}
                maxLength={GROUP_NAME_MAX_LENGTH}
                placeholder="Weekend plans"
                autoComplete="off"
                disabled={isSubmitting}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
              />
            </div>

            {selected.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="Selected members">
                {selected.map((user) => {
                  const label = user.name || user.email;
                  return (
                    <span
                      key={user.id}
                      className="inline-flex items-center gap-1 rounded-full bg-blue-900/50 px-2 py-1 text-xs text-blue-100"
                    >
                      {label}
                      <button
                        type="button"
                        onClick={() => toggleUser(user)}
                        disabled={isSubmitting}
                        aria-label={`Remove ${label}`}
                        className="rounded-full p-0.5 hover:bg-blue-800 disabled:opacity-50"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <p className="text-xs text-slate-400">
              {selected.length} selected · choose at least {GROUP_MIN_OTHER_MEMBERS} other members
              (max {GROUP_MAX_MEMBERS} total)
            </p>

            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(event) => handleQueryChange(event.target.value)}
                placeholder="Search users to add"
                aria-label="Search users to add"
                autoComplete="off"
                disabled={isSubmitting}
                className="w-full rounded-xl border border-slate-700 bg-slate-800 py-2 pl-9 pr-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {query.trim().length < 2 ? (
              <p className="px-2 py-6 text-center text-sm text-slate-400">
                Type at least 2 characters to search for users
              </p>
            ) : isSearching ? (
              <div className="flex items-center justify-center gap-2 py-6 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                Searching...
              </div>
            ) : results.length === 0 ? (
              <p className="px-2 py-6 text-center text-sm text-slate-400">No users found</p>
            ) : (
              <ul>
                {results.map((user) => {
                  const label = user.name || user.email;
                  const selectedUser = isSelected(user.id);
                  const atLimit =
                    !selectedUser && selected.length + 1 >= GROUP_MAX_MEMBERS;

                  return (
                    <li key={user.id}>
                      <button
                        type="button"
                        onClick={() => toggleUser(user)}
                        disabled={isSubmitting || atLimit}
                        aria-label={selectedUser ? `Remove ${label}` : `Add ${label}`}
                        className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition ${
                          selectedUser ? "bg-blue-900/40" : "hover:bg-slate-800"
                        } disabled:cursor-not-allowed disabled:opacity-50`}
                      >
                        <div className="relative h-9 w-9 shrink-0">
                          {user.avatar_url ? (
                            <Image
                              src={user.avatar_url}
                              alt={label}
                              fill
                              sizes="36px"
                              className="rounded-full border-2 border-blue-700 object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center rounded-full border-2 border-blue-700 bg-slate-700">
                              <span className="text-xs font-semibold text-white">
                                {label.charAt(0).toUpperCase()}
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-white">{label}</p>
                          <p className="truncate text-xs text-slate-400">{user.email}</p>
                        </div>
                        {selectedUser && <Check className="h-4 w-4 shrink-0 text-blue-400" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="space-y-2 border-t border-slate-800 p-4">
            {error && (
              <p role="alert" className="text-sm text-red-400">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={handleClose}
                disabled={isSubmitting}
                className="rounded-lg bg-slate-800 px-3 py-2 text-sm text-slate-300 transition hover:bg-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Create group
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
