import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useState } from "react";
import { useChatSocket } from "@/hooks/use-chat-socket";
import type { LocalMessage } from "@/components/chat";
import type { MessageWithSender } from "@/lib/types/api";

const mocks = vi.hoisted(() => ({
  newMessage: null as null | ((message: unknown) => void),
  joined: null as null | (() => void),
  markRead: vi.fn(),
}));

vi.mock("@/lib/socket", () => ({
  connectSocket: vi.fn(),
  joinConversation: vi.fn(),
  leaveConversation: vi.fn(),
  markConversationRead: mocks.markRead,
  onNewMessage: (callback: (message: unknown) => void) => {
    mocks.newMessage = callback;
    return () => {
      mocks.newMessage = null;
    };
  },
  onConversationJoined: (_conversationId: number, callback: () => void) => {
    mocks.joined = callback;
    return () => {
      mocks.joined = null;
    };
  },
  onTypingStart: () => () => {},
  onTypingStop: () => () => {},
  onMessageUpdated: () => () => {},
  onMessageDeleted: () => () => {},
}));

const CONVERSATION_ID = 5;
const CURRENT_USER_ID = 1;

// Stable across renders: `useChatSocket` re-subscribes when these identities
// change, so a fresh function/ref per render would loop forever in the test.
const onScrollToBottom = vi.fn();
const typingTimeoutRef = { current: null };

function serverMessage(overrides: Partial<MessageWithSender> = {}): MessageWithSender {
  return {
    id: 12,
    content: "hi",
    created_at: "2025-01-01T00:00:00.000Z",
    sender_id: 2,
    conversation_id: CONVERSATION_ID,
    is_edited: false,
    is_deleted: false,
    reply_to_id: null,
    sender: { id: 2, name: "Bob", avatar_url: null },
    reply_to: null,
    ...overrides,
  } as MessageWithSender;
}

function renderIncoming(initial: LocalMessage[] = [], onRoomJoined: () => void = () => {}) {
  return renderHook(() => {
    const [messages, setMessages] = useState<LocalMessage[]>(initial);
    useChatSocket({
      conversationId: CONVERSATION_ID,
      currentUserId: CURRENT_USER_ID,
      setMessages,
      onScrollToBottom,
      onRoomJoined,
      typingTimeoutRef,
    });
    return messages;
  });
}

beforeEach(() => {
  mocks.markRead.mockReset();
  mocks.newMessage = null;
  mocks.joined = null;
});

describe("useChatSocket incoming messages", () => {
  it("keeps the reply target id so the recipient can render the quote", () => {
    const { result } = renderIncoming();

    act(() => {
      mocks.newMessage?.(
        serverMessage({
          id: 12,
          reply_to_id: 7,
          reply_to: { content: "original text", sender: { name: "Bob" } },
        }),
      );
    });

    expect(result.current).toHaveLength(1);
    expect(result.current[0]?.reply_to_id).toBe("7");
    expect(result.current[0]?.reply_to).toEqual({
      content: "original text",
      sender: { name: "Bob" },
    });
  });

  it("keeps the reply target id when the payload has no embedded parent", () => {
    const { result } = renderIncoming();

    act(() => {
      mocks.newMessage?.(serverMessage({ id: 12, reply_to_id: 7, reply_to: null }));
    });

    expect(result.current).toHaveLength(1);
    expect(result.current[0]?.reply_to).toBeNull();
    expect(result.current[0]?.reply_to_id).toBe("7");
  });

  it("ignores messages from another conversation", () => {
    const { result } = renderIncoming();

    act(() => {
      mocks.newMessage?.(serverMessage({ conversation_id: CONVERSATION_ID + 1 }));
    });

    expect(result.current).toEqual([]);
  });

  it("does not duplicate a message the sender already has", () => {
    const existing: LocalMessage = {
      id: "12",
      content: "hi",
      created_at: "2025-01-01T00:00:00.000Z",
      sender_id: CURRENT_USER_ID,
      sender: { id: CURRENT_USER_ID, name: "Alice", avatar_url: null },
      status: "sent",
      isLocal: true,
    };
    const { result } = renderIncoming([existing]);

    act(() => {
      mocks.newMessage?.(serverMessage({ id: 12, sender_id: CURRENT_USER_ID }));
    });

    expect(result.current).toHaveLength(1);
  });

  it("does not mark the conversation read on its own", () => {
    renderIncoming();

    act(() => {
      mocks.newMessage?.(serverMessage({ sender_id: 2 }));
    });

    expect(mocks.markRead).not.toHaveBeenCalled();
  });
});

describe("useChatSocket room join", () => {
  it("calls onRoomJoined when the server acknowledges the join", () => {
    const onRoomJoined = vi.fn();
    renderIncoming([], onRoomJoined);

    act(() => {
      mocks.joined?.();
    });

    expect(onRoomJoined).toHaveBeenCalledTimes(1);
  });
});
