import { ConversationService } from '../../services/conversationService';
import db from '../../db';

jest.mock('../../db', () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));

const mockedQuery = db.query as jest.Mock;
const mockedConnect = db.connect as jest.Mock;

/**
 * A transaction client double: the conversation insert returns a new id, every
 * other statement resolves with an empty result.
 */
function makeClient(conversationId = 42) {
  const client = {
    query: jest.fn().mockImplementation((sql: string) =>
      sql.includes('INSERT INTO conversation')
        ? Promise.resolve({ rows: [{ id: conversationId }] })
        : Promise.resolve({ rows: [] }),
    ),
    release: jest.fn(),
  };
  return client;
}

describe('ConversationService.createConversation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('accepts numeric-string participant ids and creates the DM', async () => {
    const client = makeClient(42);
    mockedQuery.mockResolvedValueOnce({ rows: [] }); // no existing DM
    mockedConnect.mockResolvedValueOnce(client);

    const conversationId = await ConversationService.createConversation('10', ['5'], 'dm');

    expect(conversationId).toBe(42);
    expect(mockedQuery).toHaveBeenCalledWith(expect.stringContaining('HAVING COUNT'), [10, 5]);
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO conversation'), [
      'dm',
      null,
    ]);
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO conversation_participants'),
      [42, [10, 5]],
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('ignores id-like junk instead of dropping the whole participant', async () => {
    const client = makeClient(42);
    mockedQuery.mockResolvedValueOnce({ rows: [] });
    mockedConnect.mockResolvedValueOnce(client);

    await expect(
      ConversationService.createConversation(10, ['5', 'not-an-id', 0], 'dm'),
    ).resolves.toBe(42);

    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO conversation_participants'),
      [42, [10, 5]],
    );
  });

  it('returns the existing DM instead of creating a duplicate', async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [{ conversation_id: 77 }] });

    await expect(ConversationService.createConversation(10, ['5'], 'dm')).resolves.toBe(77);
    expect(mockedConnect).not.toHaveBeenCalled();
  });

  it('rejects a DM whose only participant is the creator', async () => {
    await expect(ConversationService.createConversation(10, ['10'], 'dm')).rejects.toThrow(
      'DM conversations must have exactly one other participant',
    );
  });

  it('rejects a DM with no valid participant ids', async () => {
    await expect(ConversationService.createConversation(10, ['nope'], 'dm')).rejects.toThrow(
      'DM conversations must have exactly one other participant',
    );
  });

  it('rejects an invalid creator id', async () => {
    await expect(ConversationService.createConversation('abc', ['5'], 'dm')).rejects.toThrow(
      'Invalid creator id',
    );
  });

  it('rolls back and releases the client when the insert fails', async () => {
    const client = makeClient();
    client.query.mockImplementation((sql: string) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return Promise.resolve({ rows: [] });
      return Promise.reject(new Error('duplicate key'));
    });
    mockedQuery.mockResolvedValueOnce({ rows: [] });
    mockedConnect.mockResolvedValueOnce(client);

    await expect(ConversationService.createConversation(10, ['5'], 'dm')).rejects.toThrow(
      'Failed to create conversation: duplicate key',
    );

    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('ConversationService.getConversationById', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns null only when no row matches', async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [] });

    await expect(ConversationService.getConversationById(5, 10)).resolves.toBeNull();
  });

  it('propagates database errors so the controller can answer 500 instead of 404', async () => {
    mockedQuery.mockRejectedValueOnce(new Error('connection reset'));

    await expect(ConversationService.getConversationById(5, 10)).rejects.toThrow('connection reset');
  });
});
