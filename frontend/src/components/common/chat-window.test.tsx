import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ChatWindow } from "./chat-window";
import { deleteConversation } from "@/lib/utils/api";
import type { ConversationWithDetails } from "@/lib/types/api";

vi.mock("@/hooks", () => ({
  useCurrentUser: () => 1,
  useChatMessages: () => ({
    messages: [],
    setMessages: vi.fn(),
    messageInput: "",
    isLoading: false,
    hasMoreMessages: false,
    isLoadingMore: false,
    handleInputChange: vi.fn(),
    handleSendMessage: vi.fn(),
    handleLoadMore: vi.fn(),
    handleRetry: vi.fn(),
    handleDeleteMessage: vi.fn(),
    loadInitialMessages: vi.fn(),
    typingTimeoutRef: { current: null },
    editingMessage: null,
    replyingTo: null,
    handleEditInit: vi.fn(),
    handleReplyInit: vi.fn(),
    handleCancelAction: vi.fn(),
  }),
  useChatSocket: () => ({ isTyping: false }),
}));

vi.mock("@/lib/socket", () => ({
  markConversationRead: vi.fn(),
}));

vi.mock("@/lib/utils/auth", () => ({
  getAuthToken: vi.fn(() => "token-123"),
}));

vi.mock("@/lib/utils/api", () => ({
  deleteConversation: vi.fn(),
}));

vi.mock("@/components/chat", async () => {
  const { ChatHeader } = await vi.importActual<
    typeof import("@/components/chat/chat-header")
  >("@/components/chat/chat-header");
  return {
    ChatHeader,
    MessageList: () => <div data-testid="messages" />,
    MessageInput: () => <div data-testid="input" />,
  };
});

vi.mock("@/components/chat/group-info-panel", () => ({
  GroupInfoPanel: () => null,
}));

const mockedDeleteConversation = vi.mocked(deleteConversation);

function makeConversation(
  overrides: Partial<ConversationWithDetails> = {},
): ConversationWithDetails {
  return {
    id: 7,
    created_at: "2026-01-01T00:00:00.000Z",
    type: "dm",
    name: null,
    participants: [
      {
        user: {
          id: 2,
          name: "Bob",
          avatar_url: null,
          status: null,
          last_seen: null,
        },
        role: "member",
        last_read_message_id: 0,
      },
    ],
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
    ...overrides,
  };
}

describe("ChatWindow conversation deletion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deletes a DM from the chat header and closes the conversation", async () => {
    const onClose = vi.fn();
    const onConversationRemoved = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    mockedDeleteConversation.mockResolvedValueOnce(undefined);

    render(
      <ChatWindow
        conversation={makeConversation()}
        onClose={onClose}
        onConversationRemoved={onConversationRemoved}
      />,
    );

    const buttons = screen.getAllByRole("button", { name: "Delete conversation" });
    fireEvent.click(buttons[0]!);

    expect(confirmSpy).toHaveBeenCalledWith(
      "Delete conversation with Bob? This will remove it for both participants.",
    );
    await waitFor(() => {
      expect(mockedDeleteConversation).toHaveBeenCalledWith(7, "token-123");
    });
    expect(onConversationRemoved).toHaveBeenCalledWith(7);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("hides deletion for group members but allows the group owner", () => {
    const memberConversation = makeConversation({
      type: "group",
      name: "Team",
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
    });
    const { unmount } = render(
      <ChatWindow conversation={memberConversation} onClose={vi.fn()} />,
    );
    expect(
      screen.queryByRole("button", { name: "Delete group" }),
    ).not.toBeInTheDocument();
    unmount();

    const ownerConversation = makeConversation({
      type: "group",
      name: "Team",
      viewer: {
        ...memberConversation.viewer,
        role: "owner",
      },
    });
    render(<ChatWindow conversation={ownerConversation} onClose={vi.fn()} />);
    expect(
      screen.getAllByRole("button", { name: "Delete group" }).length,
    ).toBeGreaterThan(0);
  });

  it("shows the server error when deletion fails", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockedDeleteConversation.mockRejectedValueOnce(new Error("Forbidden"));

    render(<ChatWindow conversation={makeConversation()} onClose={vi.fn()} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Delete conversation" })[0]!);

    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
  });
});
