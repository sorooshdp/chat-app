import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act} from "@testing-library/react";
import { useChatMessages } from "@/hooks/use-chat-messages";
import { fetchMessages, sendMessage } from "@/lib/utils/api";
import { getAuthToken } from "@/lib/utils/auth";
import { emitTypingStart, emitTypingStop } from "@/lib/socket";
import type { MessageWithSender } from "@/lib/types/api";

vi.mock("@/lib/utils/api", () => ({
  fetchMessages: vi.fn(),
  sendMessage: vi.fn(),
}));

vi.mock("@/lib/utils/auth", () => ({
  getAuthToken: vi.fn(),
}));

vi.mock("@/lib/socket", () => ({
  emitTypingStart: vi.fn(),
  emitTypingStop: vi.fn(),
}));

const mockedFetch = vi.mocked(fetchMessages);
const mockedSend = vi.mocked(sendMessage);
const mockedGetToken = vi.mocked(getAuthToken);
const mockedTypingStart = vi.mocked(emitTypingStart);
const mockedTypingStop = vi.mocked(emitTypingStop);

function serverMessage(overrides: Partial<MessageWithSender> = {}): MessageWithSender {
  return {
    id: 1,
    content: "hello",
    created_at: "2025-01-01T00:00:00.000Z",
    sender_id: 2,
    sender: { id: 2, name: "Alice", avatar_url: null },
    ...overrides,
  } as MessageWithSender;
}

function submitEvent(): React.FormEvent<HTMLFormElement> {
  return { preventDefault: vi.fn() } as unknown as React.FormEvent<HTMLFormElement>;
}

function renderUseChatMessages(overrides: Partial<Parameters<typeof useChatMessages>[0]> = {}) {
  return renderHook(() =>
    useChatMessages({
      conversationId: 10,
      currentUserId: 1,
      ...overrides,
    })
  );
}

beforeEach(() => {
  mockedGetToken.mockReturnValue("test-token");
  mockedFetch.mockResolvedValue({ messages: [], hasMore: false });
  mockedSend.mockResolvedValue(serverMessage());
  mockedTypingStart.mockImplementation(() => {});
  mockedTypingStop.mockImplementation(() => {});
});

describe("loadInitialMessages", () => {
  it("clears state when there is no conversation", async () => {
    mockedFetch.mockResolvedValue({ messages: [serverMessage()], hasMore: true });

    const { result } = renderUseChatMessages({ conversationId: null });
    await act(async () => {
      await result.current.loadInitialMessages();
    });

    expect(result.current.messages).toEqual([]);
    expect(result.current.hasMoreMessages).toBe(false);
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it("maps fetched messages into local messages", async () => {
    mockedFetch.mockResolvedValue({ messages: [serverMessage()], hasMore: true });

    const { result } = renderUseChatMessages();
    await act(async () => {
      await result.current.loadInitialMessages();
    });

    expect(mockedFetch).toHaveBeenCalledWith(10, "test-token", 50);
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]?.id).toBe("1");
    expect(result.current.messages[0]?.isLocal).toBe(false);
    expect(result.current.hasMoreMessages).toBe(true);
    expect(result.current.isLoading).toBe(false);
  });

  it("does not call the API when there is no auth token", async () => {
    mockedGetToken.mockReturnValue(null);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const { result } = renderUseChatMessages();
    await act(async () => {
      await result.current.loadInitialMessages();
    });

    expect(mockedFetch).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(consoleError).toHaveBeenCalledWith("No auth token found");
  });

  it("keeps isLoading false after a fetch failure", async () => {
    mockedFetch.mockRejectedValue(new Error("network down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const { result } = renderUseChatMessages();
    await act(async () => {
      await result.current.loadInitialMessages();
    });

    expect(result.current.messages).toEqual([]);
    expect(result.current.isLoading).toBe(false);
  });

  it("dedupes on reload, keeps the server copy and orders by id", async () => {
    mockedFetch.mockResolvedValueOnce({
      messages: [serverMessage({ id: 1, content: "one" }), serverMessage({ id: 2, content: "stale" })],
      hasMore: false,
    });
    const { result } = renderUseChatMessages();
    await act(async () => {
      await result.current.loadInitialMessages();
    });

    mockedFetch.mockResolvedValueOnce({
      messages: [
        serverMessage({ id: 3, content: "three" }),
        serverMessage({ id: 2, content: "fresh" }),
      ],
      hasMore: false,
    });
    await act(async () => {
      await result.current.loadInitialMessages();
    });

    expect(result.current.messages.map((m) => m.id)).toEqual(["1", "2", "3"]);
    expect(result.current.messages[1]?.content).toBe("fresh");
  });
});

describe("handleInputChange", () => {
  it("stores the value", () => {
    const { result } = renderUseChatMessages();

    act(() => {
      result.current.handleInputChange("hey there");
    });

    expect(result.current.messageInput).toBe("hey there");
  });

  it("emits typing start once for consecutive non-empty input", () => {
    vi.useFakeTimers();
    const { result } = renderUseChatMessages();

    act(() => result.current.handleInputChange("h"));
    act(() => result.current.handleInputChange("he"));
    act(() => result.current.handleInputChange("hey"));

    expect(mockedTypingStart).toHaveBeenCalledTimes(1);
    expect(mockedTypingStop).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("emits typing stop after the 2s idle timeout", () => {
    vi.useFakeTimers();
    const { result } = renderUseChatMessages();

    act(() => result.current.handleInputChange("hey"));
    expect(mockedTypingStart).toHaveBeenCalledWith(10);

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(mockedTypingStop).toHaveBeenCalledWith(10);
    vi.useRealTimers();
  });

  it("emits typing stop immediately when input is cleared", () => {
    const { result } = renderUseChatMessages();

    act(() => result.current.handleInputChange("hey"));
    act(() => result.current.handleInputChange("   "));

    expect(mockedTypingStop).toHaveBeenCalledWith(10);
  });

  it("does not emit typing events without a conversation", () => {
    const { result } = renderUseChatMessages({ conversationId: null });

    act(() => result.current.handleInputChange("hey"));

    expect(result.current.messageInput).toBe("hey");
    expect(mockedTypingStart).not.toHaveBeenCalled();
  });
});

describe("handleSendMessage", () => {
  it("ignores empty input", async () => {
    const { result } = renderUseChatMessages();

    act(() => result.current.handleInputChange("   "));
    await act(async () => {
      await result.current.handleSendMessage(submitEvent());
    });

    expect(mockedSend).not.toHaveBeenCalled();
    expect(result.current.messages).toEqual([]);
  });

  it("adds an optimistic message then replaces it with the server one", async () => {
    mockedSend.mockResolvedValue(serverMessage({ id: 99, content: "hi" }));
    const { result } = renderUseChatMessages();

    act(() => result.current.handleInputChange("hi"));
    await act(async () => {
      await result.current.handleSendMessage(submitEvent());
    });

    expect(mockedSend).toHaveBeenCalledWith(10, "hi", "test-token", undefined);
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]?.id).toBe("99");
    expect(result.current.messages[0]?.isLocal).toBe(true);
    expect(result.current.messageInput).toBe("");
  });

  it("clears the input immediately on send", async () => {
    let resolveSend: (value: MessageWithSender) => void = () => {};
    mockedSend.mockReturnValue(
      new Promise<MessageWithSender>((resolve) => {
        resolveSend = resolve;
      })
    );

    const { result } = renderUseChatMessages();
    act(() => result.current.handleInputChange("hi"));

    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.handleSendMessage(submitEvent());
    });

    expect(result.current.messageInput).toBe("");
    expect(result.current.messages[0]?.status).toBe("sending");

    await act(async () => {
      resolveSend(serverMessage({ id: 5 }));
      await pending;
    });
  });

  it("marks the message as failed when sending throws", async () => {
    mockedSend.mockRejectedValue(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const { result } = renderUseChatMessages();
    act(() => result.current.handleInputChange("hi"));
    await act(async () => {
      await result.current.handleSendMessage(submitEvent());
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]?.status).toBe("failed");
  });

  it("marks the message as failed when there is no auth token", async () => {
    mockedGetToken.mockReturnValue(null);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const { result } = renderUseChatMessages();
    act(() => result.current.handleInputChange("hi"));
    await act(async () => {
      await result.current.handleSendMessage(submitEvent());
    });

    expect(mockedSend).not.toHaveBeenCalled();
    expect(result.current.messages[0]?.status).toBe("failed");
  });
});

describe("handleRetry", () => {
  it("resends a failed message and replaces it", async () => {
    mockedSend.mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const { result } = renderUseChatMessages();
    act(() => result.current.handleInputChange("retry me"));
    await act(async () => {
      await result.current.handleSendMessage(submitEvent());
    });

    const failedId = result.current.messages[0]!.id;
    expect(result.current.messages[0]?.status).toBe("failed");

    mockedSend.mockResolvedValue(serverMessage({ id: 77, content: "retry me" }));
    await act(async () => {
      await result.current.handleRetry(failedId);
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]?.id).toBe("77");
  });

  it("ignores a message that is not in the failed state", async () => {
    const { result } = renderUseChatMessages();
    mockedFetch.mockResolvedValue({ messages: [serverMessage()], hasMore: false });

    await act(async () => {
      await result.current.loadInitialMessages();
    });

    await act(async () => {
      await result.current.handleRetry("1");
    });

    expect(mockedSend).not.toHaveBeenCalled();
  });
});

describe("handleLoadMore", () => {
  it("does nothing when there are no messages yet", async () => {
    const { result } = renderUseChatMessages();

    await act(async () => {
      await result.current.handleLoadMore();
    });

    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it("prepends older messages and passes the oldest id as the cursor", async () => {
    mockedFetch.mockResolvedValue({
      messages: [serverMessage({ id: 5 })],
      hasMore: false,
    });
    const { result } = renderUseChatMessages();
    await act(async () => {
      await result.current.loadInitialMessages();
    });
    expect(result.current.messages).toHaveLength(1);

    mockedFetch.mockResolvedValue({
      messages: [serverMessage({ id: 4, content: "older" })],
      hasMore: false,
    });
    await act(async () => {
      await result.current.handleLoadMore();
    });

    expect(mockedFetch).toHaveBeenLastCalledWith(10, "test-token", 50, "5");
    expect(result.current.messages.map((m) => m.id)).toEqual(["4", "5"]);
    expect(result.current.hasMoreMessages).toBe(false);
  });

  it("sets hasMoreMessages to false when the older page is empty", async () => {
    mockedFetch.mockResolvedValue({ messages: [serverMessage()], hasMore: true });
    const { result } = renderUseChatMessages();
    await act(async () => {
      await result.current.loadInitialMessages();
    });
    expect(result.current.hasMoreMessages).toBe(true);

    mockedFetch.mockResolvedValue({ messages: [], hasMore: true });
    await act(async () => {
      await result.current.handleLoadMore();
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.hasMoreMessages).toBe(false);
  });
});

describe("syncMissedMessages", () => {
  async function loadInitial(
    result: { current: ReturnType<typeof useChatMessages> },
    messages: MessageWithSender[],
    hasMore = false,
  ): Promise<void> {
    mockedFetch.mockResolvedValueOnce({ messages, hasMore });
    await act(async () => {
      await result.current.loadInitialMessages();
    });
  }

  it("appends messages newer than the newest known message", async () => {
    const { result } = renderUseChatMessages();
    await loadInitial(result, [
      serverMessage({ id: 1, content: "old" }),
      serverMessage({ id: 2, content: "known" }),
    ]);

    mockedFetch.mockResolvedValueOnce({
      messages: [
        serverMessage({ id: 2, content: "known" }),
        serverMessage({ id: 3, content: "missed" }),
      ],
      hasMore: false,
    });

    await act(async () => {
      await result.current.syncMissedMessages();
    });

    expect(mockedFetch).toHaveBeenLastCalledWith(10, "test-token", 50, undefined);
    expect(result.current.messages.map((m) => m.id)).toEqual(["1", "2", "3"]);
    expect(result.current.messages[2]?.content).toBe("missed");
  });

  it("walks older pages until it overlaps known history", async () => {
    const { result } = renderUseChatMessages();
    await loadInitial(result, [serverMessage({ id: 1 }), serverMessage({ id: 2 })]);

    mockedFetch
      .mockResolvedValueOnce({
        messages: [serverMessage({ id: 4 }), serverMessage({ id: 5 })],
        hasMore: true,
      })
      .mockResolvedValueOnce({
        messages: [serverMessage({ id: 2 }), serverMessage({ id: 3 })],
        hasMore: true,
      });

    await act(async () => {
      await result.current.syncMissedMessages();
    });

    expect(mockedFetch).toHaveBeenNthCalledWith(2, 10, "test-token", 50, undefined);
    expect(mockedFetch).toHaveBeenNthCalledWith(3, 10, "test-token", 50, "4");
    expect(result.current.messages.map((m) => m.id)).toEqual(["1", "2", "3", "4", "5"]);
    // We stopped once we reached known history, so hasMore is left alone.
    expect(result.current.hasMoreMessages).toBe(false);
  });

  it("does not duplicate messages that overlap known history", async () => {
    const { result } = renderUseChatMessages();
    await loadInitial(result, [serverMessage({ id: 1 }), serverMessage({ id: 2 })]);

    mockedFetch.mockResolvedValueOnce({
      messages: [
        serverMessage({ id: 2, content: "known" }),
        serverMessage({ id: 3, content: "new" }),
      ],
      hasMore: false,
    });

    await act(async () => {
      await result.current.syncMissedMessages();
    });

    expect(result.current.messages.map((m) => m.id)).toEqual(["1", "2", "3"]);
  });

  it("keeps optimistic messages at the end", async () => {
    let resolveSend: (value: MessageWithSender) => void = () => {};
    mockedSend.mockReturnValue(
      new Promise<MessageWithSender>((resolve) => {
        resolveSend = resolve;
      }),
    );

    const { result } = renderUseChatMessages();
    await loadInitial(result, [serverMessage({ id: 1 })]);

    act(() => {
      result.current.handleInputChange("pending");
    });
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.handleSendMessage(submitEvent());
    });

    mockedFetch.mockResolvedValueOnce({
      messages: [serverMessage({ id: 2, content: "missed" })],
      hasMore: false,
    });
    await act(async () => {
      await result.current.syncMissedMessages();
    });

    expect(result.current.messages.map((m) => m.content)).toEqual([
      "hello",
      "missed",
      "pending",
    ]);

    await act(async () => {
      resolveSend(serverMessage({ id: 3, content: "pending" }));
      await pending;
    });
  });

  it("does nothing when already caught up", async () => {
    const { result } = renderUseChatMessages();
    await loadInitial(result, [serverMessage({ id: 1 }), serverMessage({ id: 2 })]);

    mockedFetch.mockResolvedValueOnce({
      messages: [serverMessage({ id: 2 })],
      hasMore: false,
    });
    const before = result.current.messages;

    await act(async () => {
      await result.current.syncMissedMessages();
    });

    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(result.current.messages).toBe(before);
  });

  it("loads the latest page when there is no baseline yet", async () => {
    mockedFetch.mockResolvedValueOnce({
      messages: [serverMessage({ id: 1 }), serverMessage({ id: 2 })],
      hasMore: true,
    });
    const { result } = renderUseChatMessages();

    await act(async () => {
      await result.current.syncMissedMessages();
    });

    expect(result.current.messages.map((m) => m.id)).toEqual(["1", "2"]);
    expect(result.current.hasMoreMessages).toBe(true);
  });

  it("logs a failure and can sync again afterwards", async () => {
    const { result } = renderUseChatMessages();
    await loadInitial(result, [serverMessage({ id: 1 })]);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    mockedFetch.mockRejectedValueOnce(new Error("network down"));
    await act(async () => {
      await result.current.syncMissedMessages();
    });
    expect(result.current.messages.map((m) => m.id)).toEqual(["1"]);
    expect(consoleError).toHaveBeenCalled();

    mockedFetch.mockResolvedValueOnce({
      messages: [serverMessage({ id: 2 })],
      hasMore: false,
    });
    await act(async () => {
      await result.current.syncMissedMessages();
    });

    expect(result.current.messages.map((m) => m.id)).toEqual(["1", "2"]);
  });

  it("ignores a second sync request while one is in flight", async () => {
    const { result } = renderUseChatMessages();
    await loadInitial(result, [serverMessage({ id: 1 })]);

    let resolveFetch: (value: { messages: MessageWithSender[]; hasMore: boolean }) => void = () => {};
    mockedFetch.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
    );

    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.syncMissedMessages();
    });
    await act(async () => {
      await result.current.syncMissedMessages();
    });

    expect(mockedFetch).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveFetch({ messages: [serverMessage({ id: 2 })], hasMore: false });
      await first;
    });

    expect(result.current.messages.map((m) => m.id)).toEqual(["1", "2"]);
  });
});
