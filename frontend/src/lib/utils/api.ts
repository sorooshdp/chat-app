import type {
  UserProfile,
  CreateConversationResponse,
  MessageWithSender,
  ConversationWithDetails,
} from "@/lib/types/api";
import { getApiBaseUrl } from "@/lib/utils/api-base";

interface FetchMessagesResult {
  messages: MessageWithSender[];
  hasMore: boolean;
}

const API_URL = getApiBaseUrl();

/** Error that keeps the HTTP status so callers can react to 401/403. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function fetchConversations(token: string): Promise<ConversationWithDetails[]> {
  const response = await fetch(`${API_URL}/api/conversations`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new ApiError("Failed to fetch conversations", response.status);
  }

  const data = await response.json();
  return Array.isArray(data.conversations) ? data.conversations : [];
}

export interface UpdateCurrentUserInput {
  name?: string;
  avatar_url?: string | null;
  status?: string | null;
}

export async function fetchCurrentUser(token: string): Promise<UserProfile> {
  const response = await fetch(`${API_URL}/api/users/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });

  if (!response.ok) await throwApiError(response, "Failed to load profile");
  const data = await response.json();
  if (!data?.user) throw new ApiError("Failed to load profile", 500);
  return data.user as UserProfile;
}

export async function updateCurrentUser(
  input: UpdateCurrentUserInput,
  token: string,
): Promise<UserProfile> {
  const response = await fetch(`${API_URL}/api/users/me`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });

  if (!response.ok) await throwApiError(response, "Failed to update profile");
  const data = await response.json();
  if (!data?.user) throw new ApiError("Failed to update profile", 500);
  return data.user as UserProfile;
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
  token: string,
): Promise<void> {
  const response = await fetch(`${API_URL}/api/users/me/password`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ currentPassword, newPassword }),
  });

  if (!response.ok) await throwApiError(response, "Failed to update password");
}

export async function searchUsers(query: string, token: string): Promise<UserProfile[]> {
  if (query.trim().length < 2) return [];

  const response = await fetch(`${API_URL}/api/users/search?q=${encodeURIComponent(query)}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });

  if (!response.ok) throw new Error("User search failed");

  const data = await response.json();
  return data.users;
}

async function throwApiError(response: Response, fallback: string): Promise<never> {
  let message = fallback;
  try {
    const data = await response.json();
    if (data && typeof data.error === "string" && data.error.trim()) {
      message = data.error;
    }
  } catch {
    // Non-JSON error body; keep the fallback message.
  }
  throw new ApiError(message, response.status);
}

export async function createConversation(participantId: number, token: string): Promise<CreateConversationResponse> {
  const response = await fetch(`${API_URL}/api/conversations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      participantIds: [participantId],
      type: "dm",
    }),
  });

  if (!response.ok) await throwApiError(response, "Failed to create conversation");
  return response.json();
}

export async function createGroupConversation(
  name: string,
  participantIds: number[],
  token: string,
): Promise<CreateConversationResponse> {
  const response = await fetch(`${API_URL}/api/conversations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      type: "group",
      name,
      participantIds,
    }),
  });

  if (!response.ok) await throwApiError(response, "Failed to create group");
  return response.json();
}

export async function renameConversation(
  conversationId: number,
  name: string,
  token: string,
): Promise<ConversationWithDetails> {
  const response = await fetch(`${API_URL}/api/conversations/${conversationId}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });

  if (!response.ok) await throwApiError(response, "Failed to rename group");
  const data = await response.json();
  return data.conversation as ConversationWithDetails;
}

export async function addConversationParticipants(
  conversationId: number,
  participantIds: number[],
  token: string,
): Promise<ConversationWithDetails> {
  const response = await fetch(`${API_URL}/api/conversations/${conversationId}/participants`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ participantIds }),
  });

  if (!response.ok) await throwApiError(response, "Failed to add members");
  const data = await response.json();
  return data.conversation as ConversationWithDetails;
}

export async function removeConversationParticipant(
  conversationId: number,
  userId: number,
  token: string,
): Promise<ConversationWithDetails | null> {
  const response = await fetch(
    `${API_URL}/api/conversations/${conversationId}/participants/${userId}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  if (!response.ok) await throwApiError(response, "Failed to remove member");
  const data = await response.json();
  return (data.conversation as ConversationWithDetails | undefined) ?? null;
}

export async function deleteConversation(conversationId: number, token: string): Promise<void> {
  const response = await fetch(`${API_URL}/api/conversations/${conversationId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) await throwApiError(response, "Failed to delete conversation");
}

export async function fetchMessages(
  conversationId: number,
  token: string,
  limit: number = 50,
  beforeId?: string,
): Promise<FetchMessagesResult> {
  const params = new URLSearchParams();
  params.set("limit", limit.toString());
  if (beforeId) {
    params.set("before", beforeId);
  }

  const response = await fetch(`${API_URL}/api/messages/${conversationId}?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error("Failed to fetch messages");
  }

  const data = await response.json();
  return {
    messages: data.messages,
    hasMore: data.hasMore ?? false,
  };
}

export async function sendMessage(
  conversationId: number,
  content: string,
  token: string,
  replyToId?: string,
): Promise<MessageWithSender> {
  const response = await fetch(`${API_URL}/api/messages/${conversationId}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ content, replyToId }),
  });
  if (!response.ok) throw new Error("Failed to send message");
  return (await response.json()).message;
}

export async function editMessage(
  conversationId: number,
  messageId: string,
  content: string,
  token: string,
): Promise<MessageWithSender> {
  const response = await fetch(`${API_URL}/api/messages/${conversationId}/${messageId}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  if (!response.ok) throw new Error("Failed to edit message");
  return (await response.json()).message;
}

export async function deleteMessage(conversationId: number, messageId: string, token: string): Promise<void> {
  const response = await fetch(`${API_URL}/api/messages/${conversationId}/${messageId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error("Failed to delete message");
}

export async function fetchConversation(
  conversationId: number,
  token: string,
): Promise<ConversationWithDetails | null> {
  const response = await fetch(`${API_URL}/api/conversations/${conversationId}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    if (response.status === 404) {
      return null;
    }
    throw new Error("Failed to fetch conversation");
  }

  const data = await response.json();
  return data.conversation;
}
