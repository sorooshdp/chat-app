import { describe, it, expect, vi } from "vitest";
import { createRef } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { MessageList, type LocalMessage } from "./message-list";

describe("MessageList", () => {
  const mockMessages: LocalMessage[] = [
    {
      id: "1",
      content: "First message",
      created_at: "2026-10-04T09:00:00Z",
      sender_id: 2,
      sender: { id: 2, name: "Bob", avatar_url: null },
      status: "sent",
      isLocal: false,
    }
  ];

  const defaultProps = {
    messages: mockMessages,
    currentUserId: 1,
    isLoading: false,
    hasMoreMessages: false,
    isLoadingMore: false,
    isTyping: false,
    onLoadMore: vi.fn(),
    onRetry: vi.fn(),
    onDelete: vi.fn(),
  };

  it("renders a loading skeleton when isLoading is true", () => {
    const { container } = render(<MessageList {...defaultProps} isLoading={true} />);
    // Check for the pulse animation class used in the skeleton
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
    expect(screen.queryByText("First message")).not.toBeInTheDocument();
  });

  it("renders an empty state when there are no messages", () => {
    render(<MessageList {...defaultProps} messages={[]} />);
    expect(screen.getByText("No messages yet. Start the conversation!")).toBeInTheDocument();
  });

  it("renders messages when provided", () => {
    render(<MessageList {...defaultProps} />);
    expect(screen.getByText("First message")).toBeInTheDocument();
  });

  it("exposes its scroll container to the parent", () => {
    const containerRef = createRef<HTMLElement>();
    const { container } = render(<MessageList {...defaultProps} containerRef={containerRef} />);

    expect(containerRef.current).toBe(container.querySelector("section"));
  });

  it("reports scroll events so the parent can track the viewport", () => {
    const onScroll = vi.fn();
    const { container } = render(<MessageList {...defaultProps} onScroll={onScroll} />);

    fireEvent.scroll(container.querySelector("section")!);

    expect(onScroll).toHaveBeenCalledTimes(1);
  });

  it("shows the 'Load older messages' button when hasMoreMessages is true", () => {
    const onLoadMore = vi.fn();
    render(<MessageList {...defaultProps} hasMoreMessages={true} onLoadMore={onLoadMore} />);
    
    const loadBtn = screen.getByText("Load older messages");
    expect(loadBtn).toBeInTheDocument();
    
    fireEvent.click(loadBtn);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("disables the load more button and shows loading state when isLoadingMore is true", () => {
    render(<MessageList {...defaultProps} hasMoreMessages={true} isLoadingMore={true} />);
    
    const loadBtn = screen.getByRole("button", { name: /loading/i });
    expect(loadBtn).toBeDisabled();
  });

  it("renders the quoted reply for a recipient whose message only carries the parent id", () => {
    const messages: LocalMessage[] = [
      {
        id: "7",
        content: "original text",
        created_at: "2026-10-04T09:00:00Z",
        sender_id: 2,
        sender: { id: 2, name: "Bob", avatar_url: null },
        status: "sent",
        isLocal: false,
      },
      {
        id: "8",
        content: "my reply",
        created_at: "2026-10-04T09:01:00Z",
        sender_id: 1,
        sender: { id: 1, name: "Alice", avatar_url: null },
        status: "sent",
        isLocal: false,
        reply_to_id: "7",
      },
    ];

    render(<MessageList {...defaultProps} messages={messages} currentUserId={1} />);

    // The quote block duplicates the parent preview next to the reply.
    expect(screen.getAllByText("original text")).toHaveLength(2);
    expect(screen.getByText("my reply")).toBeInTheDocument();
  });

  it("marks the quoted reply when the parent message was deleted", () => {
    const messages: LocalMessage[] = [
      {
        id: "7",
        content: "",
        created_at: "2026-10-04T09:00:00Z",
        sender_id: 2,
        sender: { id: 2, name: "Bob", avatar_url: null },
        status: "sent",
        isLocal: false,
        is_deleted: true,
      },
      {
        id: "8",
        content: "my reply",
        created_at: "2026-10-04T09:01:00Z",
        sender_id: 1,
        sender: { id: 1, name: "Alice", avatar_url: null },
        status: "sent",
        isLocal: false,
        reply_to_id: "7",
      },
    ];

    render(<MessageList {...defaultProps} messages={messages} currentUserId={1} />);

    expect(screen.getAllByText("This message was deleted")).toHaveLength(2);
  });

  it("renders the unread divider before the first unread message", () => {
    const messages: LocalMessage[] = [
      {
        id: "1",
        content: "read message",
        created_at: "2026-10-04T09:00:00Z",
        sender_id: 2,
        sender: { id: 2, name: "Bob", avatar_url: null },
        status: "sent",
        isLocal: false,
      },
      {
        id: "2",
        content: "new message",
        created_at: "2026-10-04T09:01:00Z",
        sender_id: 2,
        sender: { id: 2, name: "Bob", avatar_url: null },
        status: "sent",
        isLocal: false,
      },
    ];

    render(
      <MessageList
        {...defaultProps}
        messages={messages}
        unreadDividerId="2"
      />,
    );

    const divider = screen.getByRole("separator", { name: "New messages" });
    expect(divider).toBeInTheDocument();
    const firstMessage = document.querySelector('[data-message-id="1"]');
    const secondMessage = document.querySelector('[data-message-id="2"]');
    expect(
      firstMessage!.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      divider.compareDocumentPosition(secondMessage!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("derives double-check ticks from the shared read cursor for own messages", () => {
    const messages: LocalMessage[] = [
      {
        id: "10",
        content: "read own",
        created_at: "2026-10-04T09:00:00Z",
        sender_id: 1,
        sender: { id: 1, name: "Alice", avatar_url: null },
        status: "sent",
        isLocal: false,
      },
      {
        id: "11",
        content: "unread own",
        created_at: "2026-10-04T09:01:00Z",
        sender_id: 1,
        sender: { id: 1, name: "Alice", avatar_url: null },
        status: "sent",
        isLocal: false,
      },
    ];

    const { container } = render(
      <MessageList
        {...defaultProps}
        messages={messages}
        currentUserId={1}
        sharedReadCursor={10}
      />,
    );

    const firstBubble = container.querySelector('[data-message-id="10"]')!;
    const secondBubble = container.querySelector('[data-message-id="11"]')!;
    expect(firstBubble.querySelectorAll("svg.lucide-check-check")).toHaveLength(1);
    expect(secondBubble.querySelectorAll("svg.lucide-check-check")).toHaveLength(0);
    expect(secondBubble.querySelectorAll("svg.lucide-check")).toHaveLength(1);
  });
});