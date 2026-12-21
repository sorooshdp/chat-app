import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => {
  const handlers: Record<string, ((...args: unknown[]) => void)[]> = {};
  const anyHandlers: ((event: string, ...args: unknown[]) => void)[] = [];

  const socketInstance = {
    id: "fake-socket-id",
    connected: false,
    auth: {} as Record<string, unknown>,

    on(event: string, cb: (...args: unknown[]) => void) {
      (handlers[event] ??= []).push(cb);
      return socketInstance;
    },
    once(event: string, cb: (...args: unknown[]) => void) {
      (handlers[event] ??= []).push(cb);
      return socketInstance;
    },
    off(event: string, cb?: (...args: unknown[]) => void) {
      if (!handlers[event]) return socketInstance;
      if (!cb) {
        delete handlers[event];
      } else {
        handlers[event] = handlers[event].filter((h) => h !== cb);
      }
      return socketInstance;
    },
    onAny(cb: (event: string, ...args: unknown[]) => void) {
      anyHandlers.push(cb);
      return socketInstance;
    },
    emit: vi.fn(),
    connect: vi.fn(() => {
      socketInstance.connected = true;
    }),
    disconnect: vi.fn(() => {
      socketInstance.connected = false;
    }),
    removeAllListeners: vi.fn(() => {
      for (const k of Object.keys(handlers)) delete handlers[k];
      anyHandlers.length = 0;
    }),

    /* test helpers — not part of the real API */
    __fire(event: string, ...args: unknown[]) {
      for (const cb of handlers[event] ?? []) cb(...args);
    },
    __fireAny(event: string, ...args: unknown[]) {
      for (const cb of anyHandlers) cb(event, ...args);
    },
    __reset() {
      for (const k of Object.keys(handlers)) delete handlers[k];
      anyHandlers.length = 0;
      socketInstance.connected = false;
      socketInstance.auth = {};
      socketInstance.emit.mockClear();
      socketInstance.connect.mockClear();
      socketInstance.disconnect.mockClear();
      socketInstance.removeAllListeners.mockClear();
    },
  };

  return { socketInstance, ioMock: vi.fn(() => socketInstance) };
});

vi.mock("socket.io-client", () => ({
  io: mocks.ioMock,
}));

vi.mock("./utils/auth", () => ({
  getAuthToken: () => "fake.jwt.token",
}));

type AckFn = (response: { ok?: boolean }) => void;

function emitCalls(event: string): unknown[][] {
  return mocks.socketInstance.emit.mock.calls.filter((call) => call[0] === event);
}

describe("socket", () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.socketInstance.__reset();
    mocks.ioMock.mockClear();
  });

  it("joins a room immediately when already connected", async () => {
    const { connectSocket, joinConversation } = await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = true;

    joinConversation(42);

    expect(mocks.socketInstance.emit).toHaveBeenCalledWith(
      "join:conversation",
      { conversationId: 42 },
      expect.any(Function),
    );
  });

  it("defers join until connect when not yet connected", async () => {
    const { connectSocket, joinConversation } = await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = false;

    joinConversation(7);
    // No emit yet — the socket isn't connected.
    expect(mocks.socketInstance.emit).not.toHaveBeenCalledWith(
      "join:conversation",
      { conversationId: 7 },
      expect.any(Function),
    );

    // Simulate the socket connecting.
    mocks.socketInstance.connected = true;
    mocks.socketInstance.__fire("connect");

    expect(mocks.socketInstance.emit).toHaveBeenCalledWith(
      "join:conversation",
      { conversationId: 7 },
      expect.any(Function),
    );
  });

  it("re-joins all rooms on reconnect", async () => {
    const { connectSocket, joinConversation } = await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = true;

    joinConversation(1);
    joinConversation(2);

    mocks.socketInstance.emit.mockClear();

    // Simulate a reconnect cycle: disconnect then connect.
    mocks.socketInstance.connected = false;
    mocks.socketInstance.__fire("disconnect", "transport close");
    mocks.socketInstance.connected = true;
    mocks.socketInstance.__fire("connect");

    const joinEmits = mocks.socketInstance.emit.mock.calls.filter(
      (c) => c[0] === "join:conversation",
    );
    const ids = joinEmits.map(
      (c) => (c[1] as { conversationId: number }).conversationId,
    );
    expect(ids.sort()).toEqual([1, 2]);
  });

  it("cleanup removes the exact listener that was registered", async () => {
    const { connectSocket, onNewMessage } = await import("./socket");
    connectSocket();

    const cb = vi.fn();
    const cleanup = onNewMessage(cb);

    // Fire the event once — handler should be called.
    mocks.socketInstance.__fire("message:new", { id: 1 });
    expect(cb).toHaveBeenCalledTimes(1);

    cleanup();
    mocks.socketInstance.__fire("message:new", { id: 2 });
    expect(cb).toHaveBeenCalledTimes(1); // no further calls
  });

  it("leaveConversation removes the room and emits leave", async () => {
    const { connectSocket, joinConversation, leaveConversation } =
      await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = true;

    joinConversation(3);
    mocks.socketInstance.emit.mockClear();

    leaveConversation(3);

    expect(mocks.socketInstance.emit).toHaveBeenCalledWith(
      "leave:conversation",
      { conversationId: 3 },
    );

    // After leaving, a reconnect must NOT re-join room 3.
    mocks.socketInstance.emit.mockClear();
    mocks.socketInstance.__fire("connect");
    const ids = mocks.socketInstance.emit.mock.calls
      .filter((c) => c[0] === "join:conversation")
      .map((c) => (c[1] as { conversationId: number }).conversationId);
    expect(ids).not.toContain(3);
  });

  it("markConversationRead includes the newest seen message id", async () => {
    const { connectSocket, markConversationRead } = await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = true;

    markConversationRead(42, 99);

    expect(mocks.socketInstance.emit).toHaveBeenCalledWith(
      "conversation:markRead",
      {
        conversationId: 42,
        upToMessageId: 99,
      },
      expect.any(Function),
    );
  });

  it("notifies joined listeners only after the server acknowledges the join", async () => {
    const { connectSocket, joinConversation, onConversationJoined } = await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = true;

    const onJoined = vi.fn();
    onConversationJoined(42, onJoined);
    joinConversation(42);

    expect(onJoined).not.toHaveBeenCalled();

    const joinCall = emitCalls("join:conversation")[0];
    (joinCall?.[2] as AckFn)({ ok: true });

    expect(onJoined).toHaveBeenCalledTimes(1);
  });

  it("ignores an acknowledgement for a room that was left meanwhile", async () => {
    const { connectSocket, joinConversation, leaveConversation, onConversationJoined } =
      await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = true;

    const onJoined = vi.fn();
    onConversationJoined(42, onJoined);
    joinConversation(42);
    leaveConversation(42);

    const joinCall = emitCalls("join:conversation")[0];
    (joinCall?.[2] as AckFn)({ ok: true });

    expect(onJoined).not.toHaveBeenCalled();
  });

  it("re-joins and notifies joined listeners again after a reconnect", async () => {
    const { connectSocket, joinConversation, onConversationJoined } = await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = true;

    const onJoined = vi.fn();
    onConversationJoined(42, onJoined);
    joinConversation(42);
    (emitCalls("join:conversation")[0]?.[2] as AckFn)({ ok: true });
    expect(onJoined).toHaveBeenCalledTimes(1);

    mocks.socketInstance.emit.mockClear();
    mocks.socketInstance.connected = false;
    mocks.socketInstance.__fire("disconnect", "transport close");
    mocks.socketInstance.connected = true;
    mocks.socketInstance.__fire("connect");

    const rejoined = emitCalls("join:conversation");
    expect(rejoined).toHaveLength(1);
    expect(rejoined[0]?.[1]).toEqual({ conversationId: 42 });

    (rejoined[0]?.[2] as AckFn)({ ok: true });
    expect(onJoined).toHaveBeenCalledTimes(2);
  });

  it("queues mark-read while disconnected and flushes it on connect", async () => {
    const { connectSocket, markConversationRead } = await import("./socket");
    connectSocket();

    markConversationRead(42, 99);
    expect(emitCalls("conversation:markRead")).toHaveLength(0);

    mocks.socketInstance.connected = true;
    mocks.socketInstance.__fire("connect");

    const sent = emitCalls("conversation:markRead");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.[1]).toEqual({ conversationId: 42, upToMessageId: 99 });
    (sent[0]?.[2] as AckFn)({ ok: true });

    // Once acknowledged, a later reconnect does not send it again.
    mocks.socketInstance.emit.mockClear();
    mocks.socketInstance.connected = false;
    mocks.socketInstance.__fire("disconnect", "transport close");
    mocks.socketInstance.connected = true;
    mocks.socketInstance.__fire("connect");
    expect(emitCalls("conversation:markRead")).toHaveLength(0);
  });

  it("retries an unacknowledged mark-read after reconnecting", async () => {
    const { connectSocket, markConversationRead } = await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = true;

    markConversationRead(42, 99);
    expect(emitCalls("conversation:markRead")).toHaveLength(1);

    // Connection drops before the ack arrives.
    mocks.socketInstance.emit.mockClear();
    mocks.socketInstance.connected = false;
    mocks.socketInstance.__fire("disconnect", "transport close");
    mocks.socketInstance.connected = true;
    mocks.socketInstance.__fire("connect");

    const retried = emitCalls("conversation:markRead");
    expect(retried).toHaveLength(1);
    expect(retried[0]?.[1]).toEqual({ conversationId: 42, upToMessageId: 99 });
  });

  it("sends a newer read request only after the in-flight one is acknowledged", async () => {
    const { connectSocket, markConversationRead } = await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = true;

    markConversationRead(42, 99);
    markConversationRead(42, 105);

    let sent = emitCalls("conversation:markRead");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.[1]).toEqual({ conversationId: 42, upToMessageId: 99 });

    (sent[0]?.[2] as AckFn)({ ok: true });

    sent = emitCalls("conversation:markRead");
    expect(sent).toHaveLength(2);
    expect(sent[1]?.[1]).toEqual({ conversationId: 42, upToMessageId: 105 });

    (sent[1]?.[2] as AckFn)({ ok: true });
    expect(emitCalls("conversation:markRead")).toHaveLength(2);
  });

  it("keeps the highest requested read id when a lower one arrives", async () => {
    const { connectSocket, markConversationRead } = await import("./socket");
    connectSocket();

    markConversationRead(42, 105);
    markConversationRead(42, 99);

    mocks.socketInstance.connected = true;
    mocks.socketInstance.__fire("connect");

    const sent = emitCalls("conversation:markRead");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.[1]).toEqual({ conversationId: 42, upToMessageId: 105 });
  });

  it("drops a read request the server rejects", async () => {
    const { connectSocket, markConversationRead } = await import("./socket");
    connectSocket();
    mocks.socketInstance.connected = true;

    markConversationRead(42, 99);
    const sent = emitCalls("conversation:markRead")[0];
    (sent?.[2] as AckFn)({ ok: false });

    mocks.socketInstance.emit.mockClear();
    mocks.socketInstance.connected = false;
    mocks.socketInstance.__fire("disconnect", "transport close");
    mocks.socketInstance.connected = true;
    mocks.socketInstance.__fire("connect");

    expect(emitCalls("conversation:markRead")).toHaveLength(0);
  });

  it("notifies reconnect listeners only after a reconnect", async () => {
    const { connectSocket, onSocketReconnect } = await import("./socket");
    const onReconnect = vi.fn();
    onSocketReconnect(onReconnect);

    connectSocket();
    mocks.socketInstance.connected = true;
    mocks.socketInstance.__fire("connect");
    expect(onReconnect).not.toHaveBeenCalled();

    mocks.socketInstance.connected = false;
    mocks.socketInstance.__fire("disconnect", "transport close");
    mocks.socketInstance.connected = true;
    mocks.socketInstance.__fire("connect");

    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it("disconnectSocket removes listeners before nulling", async () => {
    const { connectSocket, disconnectSocket } = await import("./socket");
    connectSocket();
    disconnectSocket();

    expect(mocks.socketInstance.removeAllListeners).toHaveBeenCalledOnce();
    expect(mocks.socketInstance.disconnect).toHaveBeenCalledOnce();
  });
});