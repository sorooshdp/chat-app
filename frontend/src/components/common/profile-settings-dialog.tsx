"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, JSX } from "react";
import Image from "next/image";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Loader2,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import type { UserProfile } from "@/lib/types/api";
import { getAuthToken } from "@/lib/utils/auth";
import { changePassword, fetchCurrentUser, updateCurrentUser } from "@/lib/utils/api";
import {
  AVATAR_ACCEPT,
  fileToAvatarDataUrl,
  getAvatarInitial,
  validateAvatarUrlInput,
} from "@/lib/utils/avatar";
import {
  getPasswordStrength,
  getStrengthColor,
  getStrengthText,
  validatePassword,
} from "@/lib/utils/password";

const MAX_NAME_LENGTH = 100;
const MAX_STATUS_LENGTH = 80;

type SettingsTab = "profile" | "password";

interface ProfileSettingsDialogProps {
  open: boolean;
  onClose: () => void;
  onProfileUpdated?: (profile: UserProfile) => void;
}

function toAvatarLink(avatarUrl: string | null): string {
  if (!avatarUrl) return "";
  try {
    const parsed = new URL(avatarUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? avatarUrl : "";
  } catch {
    return "";
  }
}

export function ProfileSettingsDialog(
  props: ProfileSettingsDialogProps,
): JSX.Element | null {
  // Mount the dialog body only while open so every open starts with a fresh
  // form and a fresh profile request.
  if (!props.open) return null;
  return <ProfileSettingsDialogContent {...props} />;
}

function ProfileSettingsDialogContent({
  onClose,
  onProfileUpdated,
}: ProfileSettingsDialogProps): JSX.Element {
  const id = useId();
  const titleId = `${id}-title`;
  const profileTabId = `${id}-tab-profile`;
  const passwordTabId = `${id}-tab-password`;
  const profilePanelId = `${id}-panel-profile`;
  const passwordPanelId = `${id}-panel-password`;
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<SettingsTab>("profile");
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isLoadingProfile, setIsLoadingProfile] = useState(true);
  const [name, setName] = useState("");
  const [status, setStatus] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarLink, setAvatarLink] = useState("");
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [isProcessingAvatar, setIsProcessingAvatar] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);
  const [isSubmittingPassword, setIsSubmittingPassword] = useState(false);

  const isBusy = isSavingProfile || isSubmittingPassword || isProcessingAvatar;

  const handleClose = useCallback((): void => {
    if (isBusy) return;
    onClose();
  }, [isBusy, onClose]);

  useEffect(() => {
    let cancelled = false;
    const token = getAuthToken();
    if (!token) {
      Promise.resolve().then(() => {
        if (cancelled) return;
        setProfileError("Authentication error. Please log in again.");
        setIsLoadingProfile(false);
      });
      return () => {
        cancelled = true;
      };
    }

    fetchCurrentUser(token)
      .then((user) => {
        if (cancelled) return;
        setProfile(user);
        setName(user.name ?? "");
        setStatus(user.status ?? "");
        setAvatarUrl(user.avatar_url ?? null);
        setAvatarLink(toAvatarLink(user.avatar_url ?? null));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setProfileError(
          error instanceof Error ? error.message : "Failed to load your profile.",
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoadingProfile(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        handleClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handleClose]);

  const handleAvatarLinkChange = (value: string): void => {
    setAvatarLink(value);
    setAvatarError(null);
    setProfileSuccess(null);
    const trimmed = value.trim();
    if (!trimmed) {
      setAvatarUrl(null);
      return;
    }
    if (validateAvatarUrlInput(trimmed) === null) {
      setAvatarUrl(trimmed);
    }
  };

  const handleAvatarFileChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || isProcessingAvatar) return;

    setIsProcessingAvatar(true);
    setAvatarError(null);
    setProfileSuccess(null);
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      setAvatarUrl(dataUrl);
      setAvatarLink("");
    } catch (error) {
      setAvatarError(
        error instanceof Error ? error.message : "Could not process that image.",
      );
    } finally {
      setIsProcessingAvatar(false);
    }
  };

  const handleRemoveAvatar = (): void => {
    setAvatarUrl(null);
    setAvatarLink("");
    setAvatarError(null);
    setProfileSuccess(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleProfileSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (isLoadingProfile || isBusy) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setProfileError("Display name is required.");
      setProfileSuccess(null);
      return;
    }
    if (trimmedName.length > MAX_NAME_LENGTH) {
      setProfileError(`Name must be ${MAX_NAME_LENGTH} characters or fewer.`);
      setProfileSuccess(null);
      return;
    }

    const normalizedStatus = status.replace(/\s+/g, " ").trim();
    if (normalizedStatus.length > MAX_STATUS_LENGTH) {
      setProfileError(`Status must be ${MAX_STATUS_LENGTH} characters or fewer.`);
      setProfileSuccess(null);
      return;
    }

    const trimmedLink = avatarLink.trim();
    if (trimmedLink) {
      const linkError = validateAvatarUrlInput(trimmedLink);
      if (linkError) {
        setAvatarError(linkError);
        setProfileSuccess(null);
        return;
      }
    }

    const token = getAuthToken();
    if (!token) {
      setProfileError("Authentication error. Please log in again.");
      return;
    }

    const nextAvatarUrl = trimmedLink || avatarUrl;
    setIsSavingProfile(true);
    setProfileError(null);
    setAvatarError(null);
    setProfileSuccess(null);
    try {
      const updated = await updateCurrentUser(
        {
          name: trimmedName,
          avatar_url: nextAvatarUrl,
          status: normalizedStatus || null,
        },
        token,
      );
      setProfile(updated);
      setName(updated.name ?? "");
      setStatus(updated.status ?? "");
      setAvatarUrl(updated.avatar_url ?? null);
      setAvatarLink(toAvatarLink(updated.avatar_url ?? null));
      setProfileSuccess("Profile saved.");
      onProfileUpdated?.(updated);
    } catch (error) {
      setProfileError(
        error instanceof Error ? error.message : "Failed to update your profile.",
      );
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handlePasswordSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (isBusy) return;

    if (!currentPassword) {
      setPasswordError("Current password is required.");
      setPasswordSuccess(null);
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError("New password must be different from your current password.");
      setPasswordSuccess(null);
      return;
    }
    const policyError = validatePassword(newPassword);
    if (policyError) {
      setPasswordError(policyError);
      setPasswordSuccess(null);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("New passwords do not match.");
      setPasswordSuccess(null);
      return;
    }

    const token = getAuthToken();
    if (!token) {
      setPasswordError("Authentication error. Please log in again.");
      return;
    }

    setIsSubmittingPassword(true);
    setPasswordError(null);
    setPasswordSuccess(null);
    try {
      await changePassword(currentPassword, newPassword, token);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSuccess("Password updated.");
    } catch (error) {
      setPasswordError(
        error instanceof Error ? error.message : "Failed to update your password.",
      );
    } finally {
      setIsSubmittingPassword(false);
    }
  };

  const strength = getPasswordStrength(newPassword);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-blue-400" />
            <h2 id={titleId} className="font-semibold text-white">
              Profile &amp; account
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isBusy}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Settings sections"
          className="flex gap-2 border-b border-slate-800 px-4 pt-3"
        >
          <button
            type="button"
            role="tab"
            id={profileTabId}
            aria-selected={activeTab === "profile"}
            aria-controls={profilePanelId}
            onClick={() => setActiveTab("profile")}
            className={`rounded-t-lg px-3 py-2 text-sm font-medium transition-colors ${
              activeTab === "profile"
                ? "border-b-2 border-blue-500 text-white"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Profile
          </button>
          <button
            type="button"
            role="tab"
            id={passwordTabId}
            aria-selected={activeTab === "password"}
            aria-controls={passwordPanelId}
            onClick={() => setActiveTab("password")}
            className={`rounded-t-lg px-3 py-2 text-sm font-medium transition-colors ${
              activeTab === "password"
                ? "border-b-2 border-blue-500 text-white"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Password
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {activeTab === "profile" && (
            <div
              role="tabpanel"
              id={profilePanelId}
              aria-labelledby={profileTabId}
              className="space-y-4"
            >
              {isLoadingProfile ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400">
                  <Loader2 className="h-5 w-5 animate-spin text-blue-400" />
                  Loading profile...
                </div>
              ) : (
                <form onSubmit={handleProfileSubmit} className="space-y-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-full border-2 border-blue-700 bg-slate-700">
                      {avatarUrl ? (
                        <Image
                          src={avatarUrl}
                          alt="Avatar preview"
                          width={80}
                          height={80}
                          unoptimized
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <span className="text-2xl font-semibold text-white">
                            {getAvatarInitial(name, profile?.email)}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={isBusy}
                          className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
                        >
                          {isProcessingAvatar ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Camera className="h-4 w-4" />
                          )}
                          {isProcessingAvatar ? "Processing..." : "Upload image"}
                        </button>
                        {(avatarUrl || avatarLink) && (
                          <button
                            type="button"
                            onClick={handleRemoveAvatar}
                            disabled={isBusy}
                            className="inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm text-red-300 transition hover:bg-red-900/30 disabled:opacity-50"
                          >
                            <Trash2 className="h-4 w-4" />
                            Remove photo
                          </button>
                        )}
                      </div>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept={AVATAR_ACCEPT}
                        aria-label="Upload avatar image"
                        className="sr-only"
                        disabled={isBusy}
                        onChange={handleAvatarFileChange}
                      />
                      <p className="text-xs text-slate-400">
                        PNG, JPEG, WebP, or GIF up to 5 MB. Images are resized to 512 px.
                      </p>

                      <div>
                        <label
                          htmlFor={`${id}-avatar-url`}
                          className="mb-1 block text-xs font-medium text-slate-300"
                        >
                          Or paste an image URL
                        </label>
                        <input
                          id={`${id}-avatar-url`}
                          type="text"
                          inputMode="url"
                          value={avatarLink}
                          onChange={(event) => handleAvatarLinkChange(event.target.value)}
                          placeholder="https://example.com/avatar.png"
                          autoComplete="off"
                          disabled={isBusy}
                          className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
                        />
                      </div>

                      {avatarError && (
                        <p
                          role="alert"
                          className="flex items-start gap-1.5 text-xs text-red-400"
                        >
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          {avatarError}
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor={`${id}-name`}
                      className="mb-1 block text-xs font-medium text-slate-300"
                    >
                      Display name
                    </label>
                    <input
                      id={`${id}-name`}
                      type="text"
                      value={name}
                      onChange={(event) => {
                        setName(event.target.value);
                        setProfileError(null);
                        setProfileSuccess(null);
                      }}
                      maxLength={MAX_NAME_LENGTH}
                      placeholder="Your name"
                      autoComplete="name"
                      disabled={isBusy}
                      className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={`${id}-status`}
                      className="mb-1 block text-xs font-medium text-slate-300"
                    >
                      Status
                    </label>
                    <input
                      id={`${id}-status`}
                      type="text"
                      value={status}
                      onChange={(event) => {
                        setStatus(event.target.value);
                        setProfileError(null);
                        setProfileSuccess(null);
                      }}
                      maxLength={MAX_STATUS_LENGTH}
                      placeholder="In a meeting"
                      autoComplete="off"
                      disabled={isBusy}
                      className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
                    />
                    <p className="mt-1 text-xs text-slate-400">
                      A short note shown on your profile. Leave blank to clear it.
                    </p>
                  </div>

                  {profileError && (
                    <p
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-red-900 bg-red-900/20 px-3 py-2 text-xs text-red-300"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      {profileError}
                    </p>
                  )}
                  {profileSuccess && (
                    <p
                      role="status"
                      className="flex items-start gap-2 rounded-lg border border-green-900 bg-green-900/20 px-3 py-2 text-xs text-green-300"
                    >
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                      {profileSuccess}
                    </p>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={isBusy}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-500 disabled:opacity-50"
                    >
                      {isSavingProfile && <Loader2 className="h-4 w-4 animate-spin" />}
                      Save changes
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {activeTab === "password" && (
            <div
              role="tabpanel"
              id={passwordPanelId}
              aria-labelledby={passwordTabId}
            >
              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor={`${id}-current-password`}
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    Current password
                  </label>
                  <input
                    id={`${id}-current-password`}
                    type="password"
                    value={currentPassword}
                    onChange={(event) => {
                      setCurrentPassword(event.target.value);
                      setPasswordError(null);
                      setPasswordSuccess(null);
                    }}
                    autoComplete="current-password"
                    disabled={isBusy}
                    className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
                  />
                </div>

                <div>
                  <label
                    htmlFor={`${id}-new-password`}
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    New password
                  </label>
                  <input
                    id={`${id}-new-password`}
                    type="password"
                    value={newPassword}
                    onChange={(event) => {
                      setNewPassword(event.target.value);
                      setPasswordError(null);
                      setPasswordSuccess(null);
                    }}
                    autoComplete="new-password"
                    disabled={isBusy}
                    className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
                  />
                  {newPassword && (
                    <div className="mt-2 space-y-1">
                      <div className="flex gap-1" aria-hidden="true">
                        {[1, 2, 3, 4].map((level) => (
                          <span
                            key={level}
                            className={`h-1 flex-1 rounded ${
                              level <= strength
                                ? getStrengthColor(newPassword)
                                : "bg-slate-700"
                            }`}
                          />
                        ))}
                      </div>
                      <p className="text-xs text-slate-400">
                        Password strength: {getStrengthText(newPassword)}. Use at least 8
                        characters with an uppercase letter, a number, and a symbol.
                      </p>
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor={`${id}-confirm-password`}
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    Confirm new password
                  </label>
                  <input
                    id={`${id}-confirm-password`}
                    type="password"
                    value={confirmPassword}
                    onChange={(event) => {
                      setConfirmPassword(event.target.value);
                      setPasswordError(null);
                      setPasswordSuccess(null);
                    }}
                    autoComplete="new-password"
                    disabled={isBusy}
                    className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
                  />
                </div>

                {passwordError && (
                  <p
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-red-900 bg-red-900/20 px-3 py-2 text-xs text-red-300"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    {passwordError}
                  </p>
                )}
                {passwordSuccess && (
                  <p
                    role="status"
                    className="flex items-start gap-2 rounded-lg border border-green-900 bg-green-900/20 px-3 py-2 text-xs text-green-300"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    {passwordSuccess}
                  </p>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-500 disabled:opacity-50"
                  >
                    {isSubmittingPassword && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Update password
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
