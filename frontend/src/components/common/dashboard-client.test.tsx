import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DashboardClient } from "./dashboard-client";
import { fetchConversations, fetchCurrentUser } from "@/lib/utils/api";
import type { ConversationWithDetails } from "@/lib/types/api";

vi.mock("@/components/common/conversation-list", () => ({
  ConversationList: (props: {
    isOpen: boolean;
    isCollapsed?: boolean;
    width?: number;
    onConversationSelect: (conversationId: number) => void;
  }) => (
    <div
      data-testid="sidebar"
      data-open={String(props.isOpen)}
      data-collapsed={String(Boolean(props.isCollapsed))}
      data-width={String(props.width ?? "")}
    >
      <button type="button" onClick={() => props.onConversationSelect(7)}>
        Select Bob
      </button>
    </div>
  ),
}));

vi.mock("@/components/common/chat-window", () => ({
  ChatWindow: (props: { conversation: ConversationWithDetails | null }) => (
    <div
      data-testid="chat"
      data-conversation-id={props.conversation ? String(props.conversation.id) : ""}
    />
  ),
}));

vi.mock("@/lib/socket", () => {
  const unsubscribe = () => () => {};
  return {
    connectSocket: vi.fn(),
    disconnectSocket: vi.fn(),
    onConversationDetails: vi.fn(unsubscribe),
    onConversationRemoved: vi.fn(unsubscribe),
    onConversationUpdate: vi.fn(unsubscribe),
    onMessagesRead: vi.fn(unsubscribe),
    onNewConversation: vi.fn(unsubscribe),
    onPresenceList: vi.fn(unsubscribe),
    onPresenceOffline: vi.fn(unsubscribe),
    onPresenceOnline: vi.fn(unsubscribe),
    onSocketReconnect: vi.fn(unsubscribe),
  };
});

vi.mock("@/lib/utils/auth", () => ({
  getAuthToken: vi.fn(() => "token-123"),
  getCurrentUserId: vi.fn(() => 1),
  clearAuthToken: vi.fn(),
}));

vi.mock("@/lib/utils/api", () => ({
  ApiError: class ApiError extends Error {
    constructor(
      message: string,
      public readonly status: number,
    ) {
      super(message);
    }
  },
  fetchConversations: vi.fn(),
  fetchConversation: vi.fn(),
  searchUsers: vi.fn(),
  createConversation: vi.fn(),
  createGroupConversation: vi.fn(),
  deleteConversation: vi.fn(),
  fetchCurrentUser: vi.fn(),
  updateCurrentUser: vi.fn(),
  changePassword: vi.fn(),
}));

const mockedFetchConversations = vi.mocked(fetchConversations);
const mockedFetchCurrentUser = vi.mocked(fetchCurrentUser);

const conversation: ConversationWithDetails = {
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
};

describe("DashboardClient sidebar controls", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedFetchConversations.mockResolvedValue([{ ...conversation }]);
    mockedFetchCurrentUser.mockResolvedValue({
      id: 1,
      name: "Alice",
      email: "alice@example.com",
      avatar_url: null,
      status: null,
      last_seen: null,
    });
  });

  it("opens and closes the dashboard menu with the hamburger button", async () => {
    render(<DashboardClient initialConversations={[conversation]} />);
    await waitFor(() => expect(mockedFetchConversations).toHaveBeenCalled());

    const menu = document.getElementById("dashboard-menu");
    expect(menu).toHaveAttribute("aria-hidden", "true");

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    expect(menu).toHaveAttribute("aria-hidden", "false");
    expect(screen.getByRole("button", { name: "New group" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Settings" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Log out" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Close menu" }));

    expect(menu).toHaveAttribute("aria-hidden", "true");
  });

  it("closes the dashboard menu from the overlay", async () => {
    render(<DashboardClient initialConversations={[conversation]} />);
    await waitFor(() => expect(mockedFetchConversations).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.click(screen.getByRole("button", { name: "Close menu overlay" }));

    expect(document.getElementById("dashboard-menu")).toHaveAttribute("aria-hidden", "true");
  });

  it("opens profile settings from the dashboard menu and loads the current profile", async () => {
    render(<DashboardClient initialConversations={[conversation]} />);
    await waitFor(() => expect(mockedFetchConversations).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    expect(document.getElementById("dashboard-menu")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("dialog", { name: "Profile & account" })).toBeInTheDocument();
    await waitFor(() =>
      expect(mockedFetchCurrentUser).toHaveBeenCalledWith("token-123"),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Display name")).toHaveValue("Alice"),
    );
  });

  it("opens the create group dialog from the dashboard menu", async () => {
    render(<DashboardClient initialConversations={[conversation]} />);
    await waitFor(() => expect(mockedFetchConversations).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.click(screen.getByRole("button", { name: "New group" }));

    expect(document.getElementById("dashboard-menu")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("dialog", { name: "Create group" })).toBeInTheDocument();
  });

  it("resizes conversations, caps growth, and collapses into an avatar rail", async () => {
    render(<DashboardClient initialConversations={[conversation]} />);
    await waitFor(() => expect(mockedFetchConversations).toHaveBeenCalled());

    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-width", "320");
    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-collapsed", "false");

    const separator = screen.getByRole("separator", { name: "Resize conversations" });
    fireEvent.pointerDown(separator, { clientX: 320, button: 0 });
    fireEvent.pointerMove(window, { clientX: 100 });
    fireEvent.pointerUp(window);

    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-collapsed", "true");

    // The collapsed rail keeps clickable avatars for switching chats.
    const bobAvatar = screen.getByRole("button", {
      name: "Open conversation with Bob",
    });
    fireEvent.click(bobAvatar);
    expect(screen.getByTestId("chat")).toHaveAttribute("data-conversation-id", "7");

    // Dragging the divider right expands the list again, capped at its limit.
    const collapsedSeparator = screen.getByRole("separator", {
      name: "Resize conversations",
    });
    fireEvent.pointerDown(collapsedSeparator, { clientX: 72, button: 0 });
    fireEvent.pointerMove(window, { clientX: 900 });
    fireEvent.pointerUp(window);

    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-collapsed", "false");
    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-width", "480");
  });
});
