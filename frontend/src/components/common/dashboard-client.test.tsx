import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DashboardClient } from "./dashboard-client";
import { fetchConversations, fetchCurrentUser } from "@/lib/utils/api";
import type { ConversationWithDetails } from "@/lib/types/api";

vi.mock("@/components/common/conversation-list", () => ({
  ConversationList: (props: {
    isOpen: boolean;
    onToggleSidebar: () => void;
    onOpenSettings?: () => void;
    onConversationSelect: (conversationId: number) => void;
  }) => (
    <div data-testid="sidebar" data-open={String(props.isOpen)}>
      <button type="button" onClick={() => props.onConversationSelect(7)}>
        Select Bob
      </button>
      <button type="button" onClick={props.onToggleSidebar}>
        Close Menu
      </button>
      {props.onOpenSettings && (
        <button type="button" onClick={props.onOpenSettings}>
          Open settings
        </button>
      )}
    </div>
  ),
}));

vi.mock("@/components/common/chat-window", () => ({
  ChatWindow: (props: {
    conversation: ConversationWithDetails | null;
    isSidebarOpen: boolean;
    onOpenSidebar?: () => void;
  }) => (
    <div data-testid="chat" data-sidebar-open={String(props.isSidebarOpen)}>
      {!props.isSidebarOpen && props.conversation && props.onOpenSidebar && (
        <button type="button" onClick={props.onOpenSidebar}>
          Open Menu
        </button>
      )}
    </div>
  ),
}));

vi.mock("@/lib/socket", () => {
  const unsubscribe = () => () => {};
  return {
    connectSocket: vi.fn(),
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
    mockedFetchConversations.mockResolvedValue([conversation]);
    mockedFetchCurrentUser.mockResolvedValue({
      id: 1,
      name: "Alice",
      email: "alice@example.com",
      avatar_url: null,
      status: null,
      last_seen: null,
    });
  });

  it("reopens the sidebar from the chat header menu button", async () => {
    render(<DashboardClient initialConversations={[conversation]} />);
    await waitFor(() => expect(mockedFetchConversations).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Select Bob" }));
    fireEvent.click(screen.getByRole("button", { name: "Close Menu" }));

    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-open", "false");
    expect(screen.getByTestId("chat")).toHaveAttribute("data-sidebar-open", "false");

    fireEvent.click(screen.getByRole("button", { name: "Open Menu" }));

    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-open", "true");
    expect(screen.getByTestId("chat")).toHaveAttribute("data-sidebar-open", "true");
  });

  it("reopens a collapsed empty sidebar from the dashboard menu button", async () => {
    render(<DashboardClient />);
    await waitFor(() => expect(mockedFetchConversations).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Close Menu" }));
    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-open", "false");

    fireEvent.click(screen.getByRole("button", { name: "Open Menu" }));
    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-open", "true");
  });

  it("opens profile settings from the sidebar and loads the current profile", async () => {
    render(<DashboardClient initialConversations={[conversation]} />);
    await waitFor(() => expect(mockedFetchConversations).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));

    expect(
      screen.getByRole("dialog", { name: "Profile & account" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(mockedFetchCurrentUser).toHaveBeenCalledWith("token-123"),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Display name")).toHaveValue("Alice"),
    );
  });
});
