import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConversationList } from "./conversation-list";
import { deleteConversation } from "@/lib/utils/api";
import type { ConversationWithDetails } from "@/lib/types/api";

vi.mock("@/lib/utils/auth", () => ({
  getAuthToken: vi.fn(() => "token-123"),
  clearAuthToken: vi.fn(),
}));

vi.mock("@/lib/socket", () => ({
  disconnectSocket: vi.fn(),
}));

vi.mock("@/lib/utils/api", () => ({
  searchUsers: vi.fn(),
  createConversation: vi.fn(),
  createGroupConversation: vi.fn(),
  deleteConversation: vi.fn(),
}));

const mockedDeleteConversation = vi.mocked(deleteConversation);

const currentUser = {
  id: 1,
  name: "Alice",
  avatar_url: null,
  status: null,
  last_seen: null,
};

function makeConversation(
  overrides: Partial<ConversationWithDetails> & {
    viewerRole?: "owner" | "member";
  } = {},
): ConversationWithDetails {
  const { viewerRole = "member", ...rest } = overrides;
  const isGroup = (rest.type ?? "dm") === "group";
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
      user: currentUser,
      role: viewerRole,
      last_read_message_id: 0,
    },
    last_message: null,
    unread_count: 0,
    ...rest,
    ...(isGroup ? { name: rest.name ?? "Team" } : {}),
  };
}

function renderList(
  conversations: ConversationWithDetails[],
  overrides: Partial<Parameters<typeof ConversationList>[0]> = {},
) {
  const props: Parameters<typeof ConversationList>[0] = {
    conversations,
    activeConversationId: null,
    onConversationSelect: vi.fn(),
    onConversationCreated: vi.fn(),
    onConversationRemoved: vi.fn(),
    onlineUsers: new Set(),
    isOpen: true,
    onToggleSidebar: vi.fn(),
    ...overrides,
  };
  return { ...render(<ConversationList {...props} />), props };
}

describe("ConversationList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps New group in the sidebar controls and opens the create-group dialog", () => {
    renderList([]);

    const newGroupButton = screen.getByRole("button", { name: /New group/i });
    fireEvent.click(newGroupButton);

    expect(screen.getByRole("dialog", { name: "Create group" })).toBeInTheDocument();
  });

  it("uses the sidebar menu button to toggle the sidebar", () => {
    const { props } = renderList([]);

    fireEvent.click(screen.getByRole("button", { name: "Close Menu" }));

    expect(props.onToggleSidebar).toHaveBeenCalledTimes(1);
  });

  it("opens settings from the sidebar", () => {
    const onOpenSettings = vi.fn();
    renderList([], { onOpenSettings });

    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));

    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("marks the sidebar hidden and inert when closed", () => {
    const { container } = renderList([], { isOpen: false });

    const sidebar = container.querySelector("#conversation-sidebar");
    expect(sidebar).toHaveAttribute("aria-hidden", "true");
    expect(sidebar?.className).toContain("-translate-x-full");
  });

  it("deletes a DM after confirmation and removes it from the list", async () => {
    const conversation = makeConversation({ id: 7 });
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    mockedDeleteConversation.mockResolvedValueOnce(undefined);
    const { props } = renderList([conversation]);

    fireEvent.click(screen.getByRole("button", { name: "Delete conversation with Bob" }));

    expect(confirmSpy).toHaveBeenCalledWith(
      "Delete conversation with Bob? This will remove it for both participants.",
    );
    await waitFor(() => {
      expect(mockedDeleteConversation).toHaveBeenCalledWith(7, "token-123");
    });
    expect(props.onConversationRemoved).toHaveBeenCalledWith(7);
    expect(props.onConversationSelect).not.toHaveBeenCalled();
  });

  it("lets a group owner delete the group", async () => {
    const conversation = makeConversation({
      id: 9,
      type: "group",
      name: "Team",
      viewerRole: "owner",
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mockedDeleteConversation.mockResolvedValueOnce(undefined);
    const { props } = renderList([conversation]);

    fireEvent.click(screen.getByRole("button", { name: "Delete group Team" }));

    await waitFor(() => {
      expect(mockedDeleteConversation).toHaveBeenCalledWith(9, "token-123");
    });
    expect(props.onConversationRemoved).toHaveBeenCalledWith(9);
  });

  it("does not expose group deletion to non-owner members", () => {
    renderList([
      makeConversation({
        id: 9,
        type: "group",
        name: "Team",
        viewerRole: "member",
      }),
    ]);

    expect(
      screen.queryByRole("button", { name: "Delete group Team" }),
    ).not.toBeInTheDocument();
  });

  it("does nothing when deletion is cancelled", () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderList([makeConversation()]);

    fireEvent.click(screen.getByRole("button", { name: "Delete conversation with Bob" }));

    expect(mockedDeleteConversation).not.toHaveBeenCalled();
  });

  it("shows the server error when deletion fails", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockedDeleteConversation.mockRejectedValueOnce(new Error("Forbidden"));
    const { props } = renderList([makeConversation()]);

    fireEvent.click(screen.getByRole("button", { name: "Delete conversation with Bob" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
    expect(props.onConversationRemoved).not.toHaveBeenCalled();
  });
});
