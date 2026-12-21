import db from '../../db';

jest.mock('../../db', () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));

type SocketHandler = (...args: unknown[]) => unknown;

interface FakeSocket {
  id: string;
  user: { id: number; email: string };
  data: Record<string, unknown>;
  rooms: Set<string>;
  handshake: { auth: { token: string } };
  emit: jest.Mock;
  on: (event: string, listener: SocketHandler) => FakeSocket;
  join: (room: string | string[]) => Promise<void>;
  leave: (room: string | string[]) => void;
  trigger: (event: string, ...args: unknown[]) => unknown;
}

interface Broadcast {
  room: string;
  event: string;
  payload: unknown;
}

const mockIoState: {
  connectionHandler: SocketHandler | null;
  broadcasts: Broadcast[];
} = {
  connectionHandler: null,
  broadcasts: [],
};

jest.mock('socket.io', () => {
  class FakeServer {
    sockets = {
      adapter: { rooms: new Map<string, Set<string>>() },
      sockets: new Map<string, FakeSocket>(),
    };
    use = jest.fn();
    emit = jest.fn();

    on(event: string, listener: SocketHandler): this {
      if (event === 'connection') {
        mockIoState.connectionHandler = listener;
      }
      return this;
    }

    to(room: string) {
      return {
        emit: (event: string, payload: unknown): void => {
          mockIoState.broadcasts.push({ room, event, payload });
        },
      };
    }
  }

  return { Server: FakeServer };
});

const mockedQuery = db.query as jest.Mock;

function createSocket(userId: number): FakeSocket {
  const handlers = new Map<string, SocketHandler>();

  const socket: FakeSocket = {
    id: `socket-${userId}`,
    user: { id: userId, email: `user${userId}@example.com` },
    data: {},
    rooms: new Set<string>(),
    handshake: { auth: { token: 'test-token' } },
    emit: jest.fn(),
    on(event, listener) {
      handlers.set(event, listener);
      return socket;
    },
    async join(room) {
      for (const name of Array.isArray(room) ? room : [room]) {
        socket.rooms.add(name);
      }
    },
    leave(room) {
      for (const name of Array.isArray(room) ? room : [room]) {
        socket.rooms.delete(name);
      }
    },
    trigger(event, ...args) {
      return handlers.get(event)?.(...args);
    },
  };

  return socket;
}

async function trigger(socket: FakeSocket, event: string, ...args: unknown[]): Promise<void> {
  await socket.trigger(event, ...args);
}

function connectSocket(userId = 1): FakeSocket {
  // The socket module opens a pg pool at import time; the fake server does
  // not need a real HTTP server.
  const { initializeSocket } = require('../../socket') as typeof import('../../socket');
  initializeSocket({} as import('http').Server);

  const handler = mockIoState.connectionHandler;
  if (!handler) throw new Error('Socket connection handler was not registered');

  const socket = createSocket(userId);
  handler(socket);
  return socket;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockIoState.connectionHandler = null;
  mockIoState.broadcasts = [];
  mockedQuery.mockReset();
  mockedQuery.mockResolvedValue({ rows: [] });
});

describe('join:conversation acknowledgement', () => {
  it('acks ok after joining the room for a participant', async () => {
    mockedQuery.mockImplementation((sql: string) =>
      Promise.resolve(
        sql.includes('FROM conversation_participants') ? { rows: [{ id: 1 }] } : { rows: [] },
      ),
    );
    const socket = connectSocket(1);
    const ack = jest.fn();

    await trigger(socket, 'join:conversation', { conversationId: 42 }, ack);

    expect(socket.rooms.has('conversation:42')).toBe(true);
    expect(ack).toHaveBeenCalledWith({ ok: true });
  });

  it('acks ok false and does not join when the user is not a participant', async () => {
    const socket = connectSocket(1);
    const ack = jest.fn();

    await trigger(socket, 'join:conversation', { conversationId: 42 }, ack);

    expect(socket.rooms.has('conversation:42')).toBe(false);
    expect(socket.emit).toHaveBeenCalledWith('error', {
      message: 'Not authorized to join this conversation',
    });
    expect(ack).toHaveBeenCalledWith({ ok: false });
  });

  it('acks ok false for an invalid payload', async () => {
    const socket = connectSocket(1);
    const ack = jest.fn();

    await trigger(socket, 'join:conversation', { conversationId: 'not-a-number' }, ack);

    expect(ack).toHaveBeenCalledWith({ ok: false });
    expect(socket.rooms.has('conversation:42')).toBe(false);
  });
});

describe('conversation:markRead acknowledgement', () => {
  function mockMarkReadQueries(options: {
    membershipRow?: Record<string, unknown> | undefined;
    updatedRow?: Record<string, unknown> | undefined;
    participants?: number[] | undefined;
  }) {
    mockedQuery.mockImplementation((sql: string) => {
      if (sql.includes('SELECT cp.last_read_message_id')) {
        return Promise.resolve({
          rows: options.membershipRow ? [options.membershipRow] : [],
        });
      }
      if (sql.includes('UPDATE conversation_participants')) {
        return Promise.resolve({
          rows: options.updatedRow ? [options.updatedRow] : [],
        });
      }
      if (sql.includes('SELECT user_id FROM conversation_participants')) {
        return Promise.resolve({
          rows: (options.participants ?? []).map((user_id) => ({ user_id })),
        });
      }
      return Promise.resolve({ rows: [] });
    });
  }

  it('acks ok and broadcasts after advancing the cursor', async () => {
    mockMarkReadQueries({
      membershipRow: { last_read_message_id: 0, max_id: 10 },
      updatedRow: { last_read_message_id: 7 },
      participants: [1, 2],
    });
    const socket = connectSocket(1);
    const ack = jest.fn();

    await trigger(socket, 'conversation:markRead', { conversationId: 5, upToMessageId: 7 }, ack);

    expect(ack).toHaveBeenCalledWith({ ok: true });
    expect(mockedQuery).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE conversation_participants'),
      [5, 1, 7],
    );
    expect(mockIoState.broadcasts).toEqual([
      {
        room: 'user:1',
        event: 'messages:read',
        payload: { conversationId: 5, readBy: 1, upToMessageId: 7 },
      },
      {
        room: 'user:2',
        event: 'messages:read',
        payload: { conversationId: 5, readBy: 1, upToMessageId: 7 },
      },
    ]);
  });

  it('acks ok without updating when the cursor is already caught up', async () => {
    mockMarkReadQueries({
      membershipRow: { last_read_message_id: 10, max_id: 10 },
    });
    const socket = connectSocket(1);
    const ack = jest.fn();

    await trigger(socket, 'conversation:markRead', { conversationId: 5, upToMessageId: 7 }, ack);

    expect(ack).toHaveBeenCalledWith({ ok: true });
    expect(mockedQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('UPDATE conversation_participants'),
      expect.anything(),
    );
    expect(mockIoState.broadcasts).toEqual([]);
  });

  it('acks ok when the conversation has no messages yet', async () => {
    mockMarkReadQueries({
      membershipRow: { last_read_message_id: 0, max_id: null },
    });
    const socket = connectSocket(1);
    const ack = jest.fn();

    await trigger(socket, 'conversation:markRead', { conversationId: 5, upToMessageId: 7 }, ack);

    expect(ack).toHaveBeenCalledWith({ ok: true });
    expect(mockIoState.broadcasts).toEqual([]);
  });

  it('acks ok when another request advanced the cursor concurrently', async () => {
    mockMarkReadQueries({
      membershipRow: { last_read_message_id: 0, max_id: 10 },
      updatedRow: undefined,
    });
    const socket = connectSocket(1);
    const ack = jest.fn();

    await trigger(socket, 'conversation:markRead', { conversationId: 5, upToMessageId: 7 }, ack);

    expect(ack).toHaveBeenCalledWith({ ok: true });
    expect(mockIoState.broadcasts).toEqual([]);
  });

  it('acks ok false when the user is not a participant', async () => {
    mockMarkReadQueries({});
    const socket = connectSocket(1);
    const ack = jest.fn();

    await trigger(socket, 'conversation:markRead', { conversationId: 5, upToMessageId: 7 }, ack);

    expect(ack).toHaveBeenCalledWith({ ok: false });
    expect(mockIoState.broadcasts).toEqual([]);
  });

  it('acks ok false for an invalid upToMessageId', async () => {
    const socket = connectSocket(1);
    const ack = jest.fn();

    await trigger(
      socket,
      'conversation:markRead',
      { conversationId: 5, upToMessageId: 'abc' },
      ack,
    );

    expect(ack).toHaveBeenCalledWith({ ok: false });
    expect(mockedQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('SELECT cp.last_read_message_id'),
      expect.anything(),
    );
  });

  it('acks ok false when the database query fails', async () => {
    mockedQuery.mockImplementation((sql: string) =>
      sql.includes('SELECT cp.last_read_message_id')
        ? Promise.reject(new Error('db down'))
        : Promise.resolve({ rows: [] }),
    );
    const socket = connectSocket(1);
    const ack = jest.fn();

    await trigger(socket, 'conversation:markRead', { conversationId: 5, upToMessageId: 7 }, ack);

    expect(ack).toHaveBeenCalledWith({ ok: false });
  });
});
