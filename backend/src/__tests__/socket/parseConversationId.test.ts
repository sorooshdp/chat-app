import { parseConversationId } from '../../socket';

// The socket module opens a pg pool at import time; the helper under test is
// pure, so a stub is enough.
jest.mock('../../db', () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));

describe('parseConversationId', () => {
  it('accepts a numeric conversationId', () => {
    expect(parseConversationId({ conversationId: 42 })).toBe(42);
  });

  it('accepts a numeric string, as sent by clients holding bigint ids', () => {
    expect(parseConversationId({ conversationId: '42' })).toBe(42);
  });

  it('rejects missing payloads and payloads without an id', () => {
    expect(parseConversationId(undefined)).toBeNull();
    expect(parseConversationId(null)).toBeNull();
    expect(parseConversationId('42')).toBeNull();
    expect(parseConversationId({})).toBeNull();
    expect(parseConversationId({ conversationId: null })).toBeNull();
  });

  it('rejects ids that are not positive integers', () => {
    expect(parseConversationId({ conversationId: 0 })).toBeNull();
    expect(parseConversationId({ conversationId: -5 })).toBeNull();
    expect(parseConversationId({ conversationId: 1.5 })).toBeNull();
    expect(parseConversationId({ conversationId: 'abc' })).toBeNull();
    expect(parseConversationId({ conversationId: '1.5' })).toBeNull();
  });
});
