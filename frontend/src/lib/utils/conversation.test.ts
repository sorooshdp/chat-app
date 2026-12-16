import { describe, it, expect } from "vitest";
import {
  applyReadReceipt,
  dedupeConversations,
  findConversation,
  getDisplayName,
  getLastMessageSenderLabel,
  getSharedReadCursor,
  isSameId,
  survivingConversationId,
  upsertConversation,
} from "@/lib/utils/conversation";
import type { ConversationWithDetails } from "@/lib/types/api";

function makeConversation(
  overrides: Partial<ConversationWithDetails> & {
    names: Array<string | null>;
    type?: "dm" | "group";
  }
): ConversationWithDetails {
  const { names, type = "dm", ...rest } = overrides;

  return {
    id: 1,
    created_at: "2025-01-01T00:00:00.000Z",
    name: null,
    type,
    participants: names.map((name, index) => ({
      user: { id: index + 1, name, avatar_url: null, status: null, last_seen: null },
      role: "member",
      last_read_message_id: 0,
    })),
    viewer: {
      user: { id: 99, name: "Viewer", avatar_url: null, status: null, last_seen: null },
      role: "member",
      last_read_message_id: 0,
    },
    last_message: null,
    unread_count: 0,
    ...rest,
  } as ConversationWithDetails;
}

describe("getDisplayName", () => {
  it("returns the group name for a group chat", () => {
    const conversation = makeConversation({
      names: ["Alice", "Bob"],
      type: "group",
      name: "Study Group",
    });

    expect(getDisplayName(conversation)).toBe("Study Group");
  });

  it("returns the single participant name for a 1:1 DM", () => {
    const conversation = makeConversation({ names: ["Alice"] });
    expect(getDisplayName(conversation)).toBe("Alice");
  });

  it("joins participant names for a multi-participant conversation", () => {
    const conversation = makeConversation({
      names: ["Alice", "Bob", "Carol"],
      type: "group",
    });

    expect(getDisplayName(conversation)).toBe("Alice, Bob, Carol");
  });

  it("skips participants with a null name", () => {
    const conversation = makeConversation({ names: ["Alice", null] });
    expect(getDisplayName(conversation)).toBe("Alice");
  });

  it("falls back to Unknown when no name is available", () => {
    const conversation = makeConversation({ names: [null, null] });
    expect(getDisplayName(conversation)).toBe("Unknown");
  });

  it("falls back to Unknown for an empty participant list", () => {
    const conversation = makeConversation({ names: [] });
    expect(getDisplayName(conversation)).toBe("Unknown");
  });
});

describe("isSameId", () => {
  it("matches numbers and numeric strings", () => {
    expect(isSameId(42, "42")).toBe(true);
  });

  it("rejects missing or non-numeric ids", () => {
    expect(isSameId(null, undefined)).toBe(false);
    expect(isSameId("abc", "abc")).toBe(false);
  });
});

describe("upsertConversation", () => {
  const existing = makeConversation({
    id: 10,
    names: ["Bob"],
    last_message: {
      content: "old message",
      created_at: "2025-01-01T00:00:00.000Z",
      sender_id: 1,
    },
  });

  it("prepends a conversation that is not in the list", () => {
    const incoming = makeConversation({
      id: 20,
      names: ["Carol"],
      participants: [
        {
          user: { id: 2, name: "Carol", avatar_url: null, status: "offline", last_seen: null },
          role: "member",
          last_read_message_id: 0,
        },
      ],
    });

    const result = upsertConversation([existing], incoming);

    expect(result).toHaveLength(2);
    expect(result[0]).toBe(incoming);
  });

  it("replaces the row with the same id instead of adding a duplicate", () => {
    const incoming = { ...existing, unread_count: 3 };

    const result = upsertConversation([existing], incoming);

    expect(result).toHaveLength(1);
    expect(result[0]?.unread_count).toBe(3);
  });

  it("treats a numeric-string id as the same conversation", () => {
    const incoming = {
      ...existing,
      id: "10" as unknown as number,
      unread_count: 2,
    };

    const result = upsertConversation([existing], incoming);

    expect(result).toHaveLength(1);
    expect(result[0]?.unread_count).toBe(2);
  });

  it("keeps one row for a DM when an older backend returns a new id", () => {
    const duplicate = makeConversation({
      id: 99,
      names: ["Bob"],
      last_message: {
        content: "newer message",
        created_at: "2025-01-02T00:00:00.000Z",
        sender_id: 1,
      },
    });

    const result = upsertConversation([existing], duplicate);

    expect(result).toEqual([existing]);
  });

  it("adopts the incoming DM when the existing row has no messages", () => {
    const empty = makeConversation({ id: 10, names: ["Bob"] });
    const duplicate = makeConversation({
      id: 99,
      names: ["Bob"],
      last_message: {
        content: "first message",
        created_at: "2025-01-02T00:00:00.000Z",
        sender_id: 1,
      },
    });

    const result = upsertConversation([empty], duplicate);

    expect(result).toEqual([duplicate]);
  });
});

describe("findConversation", () => {
  it("finds the existing DM even when the ids differ", () => {
    const existing = makeConversation({ id: 10, names: ["Bob"] });
    const incoming = makeConversation({ id: 99, names: ["Bob"] });

    expect(findConversation([existing], incoming)).toBe(existing);
  });
});

describe("survivingConversationId", () => {
  it("keeps the existing row's id when the DM already has history", () => {
    const existing = makeConversation({
      id: 10,
      names: ["Bob"],
      last_message: {
        content: "hello",
        created_at: "2025-01-02T00:00:00.000Z",
        sender_id: 1,
      },
    });
    const incoming = makeConversation({ id: 99, names: ["Bob"] });

    expect(survivingConversationId([existing], incoming)).toBe(10);
  });

  it("returns the incoming id when the list has no matching row", () => {
    const incoming = makeConversation({ id: 99, names: ["Carol"] });
    expect(survivingConversationId([], incoming)).toBe(99);
  });
});

describe("dedupeConversations", () => {
  it("keeps one DM per person, preferring the row with messages", () => {
    const empty = makeConversation({ id: 10, names: ["Bob"] });
    const withMessage = makeConversation({
      id: 11,
      names: ["Bob"],
      last_message: {
        content: "hello",
        created_at: "2025-01-02T00:00:00.000Z",
        sender_id: 1,
      },
    });

    expect(dedupeConversations([empty, withMessage])).toEqual([withMessage]);
  });

  it("keeps distinct groups and DMs", () => {
    const dm = makeConversation({ id: 1, names: ["Bob"] });
    const group = makeConversation({ id: 2, names: ["Alice", "Bob"], type: "group" });

    expect(dedupeConversations([dm, group])).toEqual([dm, group]);
  });
});

describe("getSharedReadCursor", () => {
  it("returns the minimum cursor across other participants", () => {
    const conversation = makeConversation({ names: ["Alice", "Bob"] });
    conversation.participants = [
      {
        user: { id: 1, name: "Alice", avatar_url: null, status: null, last_seen: null },
        role: "member",
        last_read_message_id: 12,
      },
      {
        user: { id: 2, name: "Bob", avatar_url: null, status: null, last_seen: null },
        role: "member",
        last_read_message_id: 8,
      },
    ];

    expect(getSharedReadCursor(conversation)).toBe(8);
  });

  it("returns null for a solo group so ticks stay single", () => {
    const conversation = makeConversation({ names: [], type: "group", name: "Solo" });
    expect(getSharedReadCursor(conversation)).toBeNull();
  });
});

describe("getLastMessageSenderLabel", () => {
  const conversation = makeConversation({
    names: ["Alice", "Bob"],
    type: "group",
    name: "Team",
    last_message: {
      content: "hi",
      created_at: "2025-01-01T00:00:00.000Z",
      sender_id: 2,
    },
  });

  it("labels the viewer's own message as You", () => {
    const own = {
      ...conversation,
      last_message: { ...conversation.last_message!, sender_id: conversation.viewer.user.id },
    };
    expect(getLastMessageSenderLabel(own)).toBe("You");
  });

  it("uses the sender's participant name", () => {
    expect(getLastMessageSenderLabel(conversation)).toBe("Bob");
  });
});

describe("applyReadReceipt", () => {
  it("advances the viewer cursor and clears unread count for own receipts", () => {
    const conversation = makeConversation({
      names: ["Alice"],
      unread_count: 3,
    });
    const viewerId = conversation.viewer.user.id;

    const result = applyReadReceipt(
      [conversation],
      { conversationId: conversation.id, readBy: viewerId, upToMessageId: 14 },
      viewerId,
    );

    expect(result[0]?.unread_count).toBe(0);
    expect(result[0]?.viewer.last_read_message_id).toBe(14);
    expect(result[0]?.viewer_last_read_message_id).toBe(14);
  });

  it("advances the matching participant cursor for other receipts without moving backwards", () => {
    const conversation = makeConversation({ names: ["Alice"] });
    conversation.participants = [
      {
        user: { id: 1, name: "Alice", avatar_url: null, status: null, last_seen: null },
        role: "member",
        last_read_message_id: 10,
      },
    ];

    const result = applyReadReceipt(
      [conversation],
      { conversationId: conversation.id, readBy: 1, upToMessageId: 9 },
      99,
    );

    expect(result[0]?.participants[0]?.last_read_message_id).toBe(10);

    const advanced = applyReadReceipt(
      result,
      { conversationId: conversation.id, readBy: 1, upToMessageId: 15 },
      99,
    );
    expect(advanced[0]?.participants[0]?.last_read_message_id).toBe(15);
  });

  it("ignores receipts for another conversation", () => {
    const conversation = makeConversation({ names: ["Alice"] });
    const result = applyReadReceipt(
      [conversation],
      { conversationId: 999, readBy: 99, upToMessageId: 15 },
      99,
    );

    expect(result[0]).toBe(conversation);
  });
});
