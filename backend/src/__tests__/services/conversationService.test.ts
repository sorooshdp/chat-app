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
    mockedConnect.mockResolvedValueOnce(client);

    const conversationId = await ConversationService.createConversation('10', ['5'], 'dm');

    expect(conversationId).toBe(42);
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('HAVING COUNT'), [10, 5]);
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
    const client = makeClient();
    client.query.mockImplementation((sql: string) => {
      if (sql.includes('HAVING COUNT')) {
        return Promise.resolve({ rows: [{ conversation_id: 77 }] });
      }
      return Promise.resolve({ rows: [] });
    });
    mockedConnect.mockResolvedValueOnce(client);

    await expect(ConversationService.createConversation(10, ['5'], 'dm')).resolves.toBe(77);

    expect(client.query).toHaveBeenCalledWith('COMMIT');
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO conversation'),
      expect.anything(),
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('takes the per-pair lock before looking for an existing DM', async () => {
    const client = makeClient(42);
    mockedConnect.mockResolvedValueOnce(client);

    await ConversationService.createConversation(10, ['5'], 'dm');

    const sqlCalls = client.query.mock.calls.map(([sql]) => sql as string);
    const lockIndex = sqlCalls.findIndex((sql) => sql.includes('pg_advisory_xact_lock'));
    const findIndex = sqlCalls.findIndex((sql) => sql.includes('HAVING COUNT'));
    const insertIndex = sqlCalls.findIndex((sql) => sql.includes('INSERT INTO conversation'));

    expect(lockIndex).toBeGreaterThan(-1);
    expect(lockIndex).toBeLessThan(findIndex);
    expect(findIndex).toBeLessThan(insertIndex);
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
      if (sql.includes('INSERT INTO conversation')) return Promise.reject(new Error('duplicate key'));
      return Promise.resolve({ rows: [] });
    });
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

/**
 * A transaction client whose query results are dispatched by SQL fragment.
 * First matching matcher wins; unmatched statements resolve with empty rows.
 */
function makeScriptedClient(
  matchers: Array<[substring: string, result: unknown]> = [],
  conversationId = 42,
) {
  return {
    query: jest.fn().mockImplementation((sql: string) => {
      if (sql.includes('INSERT INTO conversation')) {
        return Promise.resolve({ rows: [{ id: conversationId }] });
      }
      const matcher = matchers.find(([fragment]) => sql.includes(fragment));
      if (matcher) return Promise.resolve(matcher[1]);
      return Promise.resolve({ rows: [] });
    }),
    release: jest.fn(),
  };
}

function lockMatchers(
  role: 'owner' | 'member',
  type: 'group' | 'dm' = 'group',
): Array<[string, unknown]> {
  return [
    ['FROM conversation WHERE id = $1 FOR UPDATE', { rows: [{ id: 5, type }] }],
    ['SELECT role FROM conversation_participants', { rows: [{ role }] }],
  ];
}

describe('ConversationService group creation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates a group with the creator as owner and everyone else as member', async () => {
    const client = makeScriptedClient([
      ['SELECT id FROM users WHERE id = ANY', { rows: [{ id: 10 }, { id: 2 }, { id: 3 }] }],
    ]);
    mockedConnect.mockResolvedValueOnce(client);

    await expect(
      ConversationService.createConversation(10, [2, 3, '2', 'junk'], 'group', '  Team  '),
    ).resolves.toBe(42);

    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO conversation'), [
      'group',
      'Team',
    ]);
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining("CASE WHEN t.user_id = $3 THEN 'owner' ELSE 'member' END"),
      [42, [10, 2, 3], 10],
    );
    expect(client.query).toHaveBeenCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rejects a missing or too-long group name', async () => {
    await expect(
      ConversationService.createConversation(10, [2, 3], 'group', '   '),
    ).rejects.toMatchObject({ status: 400, message: 'Group name is required' });
    await expect(
      ConversationService.createConversation(10, [2, 3], 'group', 'x'.repeat(81)),
    ).rejects.toMatchObject({ status: 400 });
    expect(mockedConnect).not.toHaveBeenCalled();
  });

  it('requires at least two other participants and allows at most 50 members', async () => {
    await expect(
      ConversationService.createConversation(10, [2, 10, 'bad'], 'group', 'Team'),
    ).rejects.toMatchObject({ status: 400 });

    // The creator (10) is in this range too, so 51 ids leaves 50 others = 51 total.
    const tooMany = Array.from({ length: 51 }, (_, index) => index + 2);
    await expect(
      ConversationService.createConversation(10, tooMany, 'group', 'Team'),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects nonexistent users and rolls back', async () => {
    const client = makeScriptedClient([
      ['SELECT id FROM users WHERE id = ANY', { rows: [{ id: 10 }, { id: 2 }] }],
    ]);
    mockedConnect.mockResolvedValueOnce(client);

    await expect(
      ConversationService.createConversation(10, [2, 3], 'group', 'Team'),
    ).rejects.toMatchObject({ status: 400, message: 'One or more participants do not exist' });

    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('ConversationService group management', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lets only the owner rename the group', async () => {
    const ownerClient = makeScriptedClient(lockMatchers('owner'));
    mockedConnect.mockResolvedValueOnce(ownerClient);

    await ConversationService.renameGroup(5, 10, '  New Name  ');
    expect(ownerClient.query).toHaveBeenCalledWith(
      'UPDATE conversation SET name = $1 WHERE id = $2',
      ['New Name', 5],
    );
    expect(ownerClient.query).toHaveBeenCalledWith('COMMIT');

    const memberClient = makeScriptedClient(lockMatchers('member'));
    mockedConnect.mockResolvedValueOnce(memberClient);
    await expect(ConversationService.renameGroup(5, 11, 'Nope')).rejects.toMatchObject({
      status: 403,
    });
    expect(memberClient.query).toHaveBeenCalledWith('ROLLBACK');
  });

  it('rejects actions on DMs and missing conversations', async () => {
    const dmClient = makeScriptedClient(lockMatchers('owner', 'dm'));
    mockedConnect.mockResolvedValueOnce(dmClient);
    await expect(ConversationService.renameGroup(5, 10, 'Name')).rejects.toMatchObject({
      status: 400,
    });

    const missingClient = makeScriptedClient([]);
    missingClient.query.mockImplementation((sql: string) => {
      if (sql.includes('FOR UPDATE')) return Promise.resolve({ rows: [] });
      return Promise.resolve({ rows: [] });
    });
    mockedConnect.mockResolvedValueOnce(missingClient);
    await expect(ConversationService.deleteConversation(5, 10)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('adds new members with a cursor at the latest message id', async () => {
    const client = makeScriptedClient([
      ...lockMatchers('owner'),
      ['SELECT user_id FROM conversation_participants', { rows: [{ user_id: 10 }] }],
      ['SELECT id FROM users WHERE id = ANY', { rows: [{ id: 2 }] }],
      ['SELECT MAX(id) AS max_id FROM messages', { rows: [{ max_id: 77 }] }],
    ]);
    mockedConnect.mockResolvedValueOnce(client);

    await expect(
      ConversationService.addGroupParticipants(5, 10, [2, 10]),
    ).resolves.toEqual({ addedUserIds: [2], participantIds: [10, 2] });

    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO conversation_participants'),
      [5, [2], 77],
    );
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  it('rejects adding existing members with 409 and unknown users with 400', async () => {
    const alreadyClient = makeScriptedClient([
      ...lockMatchers('owner'),
      ['SELECT user_id FROM conversation_participants', { rows: [{ user_id: 2 }] }],
    ]);
    mockedConnect.mockResolvedValueOnce(alreadyClient);
    await expect(ConversationService.addGroupParticipants(5, 10, [2])).rejects.toMatchObject({
      status: 409,
    });

    const unknownClient = makeScriptedClient([
      ...lockMatchers('owner'),
      ['SELECT user_id FROM conversation_participants', { rows: [{ user_id: 10 }] }],
      ['SELECT id FROM users WHERE id = ANY', { rows: [] }],
      ['SELECT MAX(id) AS max_id FROM messages', { rows: [{ max_id: 0 }] }],
    ]);
    mockedConnect.mockResolvedValueOnce(unknownClient);
    await expect(ConversationService.addGroupParticipants(5, 10, [2])).rejects.toMatchObject({
      status: 400,
    });
  });

  it('promotes the earliest remaining member when the owner leaves', async () => {
    const client = makeScriptedClient([
      ...lockMatchers('owner'),
      [
        'SELECT user_id, role FROM conversation_participants',
        { rows: [{ user_id: 10, role: 'owner' }, { user_id: 11, role: 'member' }, { user_id: 12, role: 'member' }] },
      ],
      [
        'SELECT user_id FROM conversation_participants',
        { rows: [{ user_id: 11 }] },
      ],
    ]);
    mockedConnect.mockResolvedValueOnce(client);

    await expect(ConversationService.removeGroupParticipant(5, 10, 10)).resolves.toEqual({
      deleted: false,
      participantIds: [11, 12],
    });

    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining("SET role = 'owner'"),
      [5, 11],
    );
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  it('deletes the group when the last member leaves', async () => {
    const client = makeScriptedClient([
      ...lockMatchers('member'),
      ['SELECT user_id, role FROM conversation_participants', { rows: [{ user_id: 10, role: 'member' }] }],
    ]);
    mockedConnect.mockResolvedValueOnce(client);

    await expect(ConversationService.removeGroupParticipant(5, 10, 10)).resolves.toEqual({
      deleted: true,
      participantIds: [],
    });
    expect(client.query).toHaveBeenCalledWith('DELETE FROM conversation WHERE id = $1', [5]);
  });

  it('prevents members from removing others and owners from being removed', async () => {
    const memberClient = makeScriptedClient([
      ...lockMatchers('member'),
      [
        'SELECT user_id, role FROM conversation_participants',
        { rows: [{ user_id: 10, role: 'owner' }, { user_id: 11, role: 'member' }] },
      ],
    ]);
    mockedConnect.mockResolvedValueOnce(memberClient);
    await expect(ConversationService.removeGroupParticipant(5, 11, 10)).rejects.toMatchObject({
      status: 403,
    });

    const ownerTargetClient = makeScriptedClient([
      ...lockMatchers('owner'),
      [
        'SELECT user_id, role FROM conversation_participants',
        { rows: [{ user_id: 10, role: 'owner' }, { user_id: 11, role: 'member' }] },
      ],
    ]);
    mockedConnect.mockResolvedValueOnce(ownerTargetClient);
    await expect(ConversationService.removeGroupParticipant(5, 10, 11)).resolves.toEqual({
      deleted: false,
      participantIds: [10],
    });
  });

  it('only lets the owner delete a group and returns all participant ids', async () => {
    const memberClient = makeScriptedClient(lockMatchers('member'));
    mockedConnect.mockResolvedValueOnce(memberClient);
    await expect(ConversationService.deleteConversation(5, 11)).rejects.toMatchObject({
      status: 403,
    });

    const ownerClient = makeScriptedClient([
      ...lockMatchers('owner'),
      [
        'SELECT user_id FROM conversation_participants',
        { rows: [{ user_id: 10 }, { user_id: 11 }] },
      ],
    ]);
    mockedConnect.mockResolvedValueOnce(ownerClient);
    await expect(ConversationService.deleteConversation(5, 10)).resolves.toEqual([10, 11]);
    expect(ownerClient.query).toHaveBeenCalledWith('DELETE FROM conversation WHERE id = $1', [5]);
  });

  it('lets either participant delete a direct conversation', async () => {
    const client = makeScriptedClient([
      ...lockMatchers('member', 'dm'),
      [
        'SELECT user_id FROM conversation_participants',
        { rows: [{ user_id: 10 }, { user_id: 11 }] },
      ],
    ]);
    mockedConnect.mockResolvedValueOnce(client);

    await expect(ConversationService.deleteConversation(5, 11)).resolves.toEqual([10, 11]);
    expect(client.query).toHaveBeenCalledWith('DELETE FROM conversation WHERE id = $1', [5]);
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  it('rejects deletion by a non-participant and rolls back', async () => {
    const client = makeScriptedClient([
      ['FROM conversation WHERE id = $1 FOR UPDATE', { rows: [{ id: 5, type: 'dm' }] }],
      ['SELECT role FROM conversation_participants', { rows: [] }],
    ]);
    mockedConnect.mockResolvedValueOnce(client);

    await expect(ConversationService.deleteConversation(5, 99)).rejects.toMatchObject({
      status: 404,
    });
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.query).not.toHaveBeenCalledWith(
      'DELETE FROM conversation WHERE id = $1',
      expect.anything(),
    );
  });
});
