import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  changePassword,
  deleteConversation,
  fetchConversations,
  fetchCurrentUser,
  updateCurrentUser,
} from "@/lib/utils/api";
import type { ConversationWithDetails } from "@/lib/types/api";

const fetchMock = vi.fn();

vi.stubGlobal("fetch", fetchMock);

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

const conversation = {
  id: 7,
  created_at: "2025-01-01T00:00:00.000Z",
  type: "dm",
  name: null,
  participants: [],
  viewer: {
    user: {
      id: 1,
      name: "Alice",
      avatar_url: null,
      status: null,
      last_seen: null,
    },
    role: "member",
    last_read_message_id: 0,
  },
  last_message: null,
  unread_count: 0,
} satisfies ConversationWithDetails;

describe("fetchConversations", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("returns the conversation list and sends the token", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ conversations: [conversation] }));

    await expect(fetchConversations("token-123")).resolves.toEqual([conversation]);

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/conversations"),
      expect.objectContaining({
        headers: { Authorization: "Bearer token-123" },
        cache: "no-store",
      }),
    );
  });

  it("throws an ApiError with the status so callers can detect 401", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "Unauthorized" }, 401));

    await expect(fetchConversations("expired")).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
    });
    await expect(fetchConversations("expired")).rejects.toBeInstanceOf(ApiError);
  });

  it("returns an empty list for an unexpected payload", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ conversations: null }));

    await expect(fetchConversations("token-123")).resolves.toEqual([]);
  });
});

const profile = {
  id: 1,
  name: "Alice",
  email: "alice@example.com",
  avatar_url: null,
  status: null,
  last_seen: null,
};

describe("profile API helpers", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("fetches the current profile with the auth token", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ user: profile }));

    await expect(fetchCurrentUser("token-123")).resolves.toEqual(profile);

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/users/me"),
      expect.objectContaining({
        headers: { Authorization: "Bearer token-123" },
        cache: "no-store",
      }),
    );
  });

  it("surfaces the server message when loading the profile fails", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "User not found." }, 404));

    await expect(fetchCurrentUser("token-123")).rejects.toMatchObject({
      name: "ApiError",
      status: 404,
      message: "User not found.",
    });
  });

  it("updates the current profile with a PATCH request", async () => {
    const updated = {
      ...profile,
      name: "Ada",
      avatar_url: "https://example.com/ada.png",
      status: "In a meeting",
    };
    fetchMock.mockResolvedValue(jsonResponse({ user: updated }));

    await expect(
      updateCurrentUser(
        {
          name: "Ada",
          avatar_url: "https://example.com/ada.png",
          status: "In a meeting",
        },
        "token-123",
      ),
    ).resolves.toEqual(updated);

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/users/me"),
      expect.objectContaining({
        method: "PATCH",
        headers: {
          Authorization: "Bearer token-123",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: "Ada",
          avatar_url: "https://example.com/ada.png",
          status: "In a meeting",
        }),
      }),
    );
  });

  it("changes the password with current and new passwords", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: "Password updated" }));

    await expect(
      changePassword("Password123!", "NewPassword456!", "token-123"),
    ).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/users/me/password"),
      expect.objectContaining({
        method: "PUT",
        headers: {
          Authorization: "Bearer token-123",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          currentPassword: "Password123!",
          newPassword: "NewPassword456!",
        }),
      }),
    );
  });

  it("throws the server error when password change is rejected", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: "Current password is incorrect." }, 400),
    );

    await expect(
      changePassword("WrongPassword1!", "NewPassword456!", "token-123"),
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 400,
      message: "Current password is incorrect.",
    });
  });
});

describe("deleteConversation", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("sends a DELETE request with the auth token", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ deleted: true }));

    await expect(deleteConversation(42, "token-123")).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/conversations/42"),
      expect.objectContaining({
        method: "DELETE",
        headers: { Authorization: "Bearer token-123" },
      }),
    );
  });

  it("throws the server error for a failed deletion", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "Forbidden" }, 403));

    await expect(deleteConversation(42, "token-123")).rejects.toMatchObject({
      name: "ApiError",
      status: 403,
      message: "Forbidden",
    });
  });
});
