import { describe, expect, it } from "vitest";
import { countUnseenMessages, firstUnreadMessageId, isNearBottom } from "./scroll";

function message(
  id: string,
  createdAt: string,
  senderId: number,
  extra?: { isLocal?: boolean; is_read?: boolean },
) {
  return {
    id,
    created_at: createdAt,
    sender_id: senderId,
    ...extra,
  };
}

describe("isNearBottom", () => {
  it("is true when the element is scrolled to the bottom", () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 800, clientHeight: 200 })).toBe(true);
  });

  it("allows a small gap so slight rounding does not count as scrolled up", () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 790, clientHeight: 200 })).toBe(true);
  });

  it("is false once the user scrolls away from the bottom", () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 200 })).toBe(false);
  });

  it("treats an empty list as being at the bottom", () => {
    expect(isNearBottom({ scrollHeight: 0, scrollTop: 0, clientHeight: 0 })).toBe(true);
  });

  it("honors a custom threshold", () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 750, clientHeight: 200 }, 100)).toBe(true);
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 750, clientHeight: 200 }, 10)).toBe(false);
  });
});

describe("firstUnreadMessageId", () => {
  const me = 1;
  const other = 2;

  it("returns null without a current user or unread messages", () => {
    const messages = [message("1", "2026-01-01T10:00:00.000Z", other, { is_read: false })];
    expect(firstUnreadMessageId(messages, null)).toBeNull();
    expect(
      firstUnreadMessageId(
        [message("1", "2026-01-01T10:00:00.000Z", other, { is_read: true })],
        me,
      ),
    ).toBeNull();
  });

  it("returns the oldest unread message from someone else", () => {
    const messages = [
      message("1", "2026-01-01T10:00:00.000Z", other, { is_read: true }),
      message("2", "2026-01-01T10:01:00.000Z", other, { is_read: false }),
      message("3", "2026-01-01T10:02:00.000Z", other, { is_read: false }),
    ];
    expect(firstUnreadMessageId(messages, me)).toBe("2");
  });

  it("ignores own, local and already-read messages", () => {
    const messages = [
      message("1", "2026-01-01T10:00:00.000Z", me, { is_read: false }),
      message("temp-2", "2026-01-01T10:01:00.000Z", other, { isLocal: true, is_read: false }),
      message("3", "2026-01-01T10:02:00.000Z", other, { is_read: true }),
      message("4", "2026-01-01T10:03:00.000Z", other, { is_read: false }),
    ];
    expect(firstUnreadMessageId(messages, me)).toBe("4");
  });
});

describe("countUnseenMessages", () => {
  const me = 1;
  const other = 2;

  it("returns 0 without an anchor or a known current user", () => {
    const messages = [message("1", "2026-01-01T10:00:00.000Z", other)];
    expect(countUnseenMessages(messages, null, me)).toBe(0);
    expect(
      countUnseenMessages(messages, { id: "1", created_at: "2026-01-01T10:00:00.000Z" }, null),
    ).toBe(0);
  });

  it("counts only messages that arrived after the anchor", () => {
    const messages = [
      message("1", "2026-01-01T10:00:00.000Z", other),
      message("2", "2026-01-01T10:01:00.000Z", other),
      message("3", "2026-01-01T10:02:00.000Z", other),
    ];

    expect(
      countUnseenMessages(messages, { id: "1", created_at: "2026-01-01T10:00:00.000Z" }, me),
    ).toBe(2);
  });

  it("ignores the user's own messages and pending local messages", () => {
    const messages = [
      message("1", "2026-01-01T10:00:00.000Z", other),
      message("2", "2026-01-01T10:01:00.000Z", me),
      message("temp-3", "2026-01-01T10:02:00.000Z", me, { isLocal: true }),
    ];

    expect(
      countUnseenMessages(messages, { id: "1", created_at: "2026-01-01T10:00:00.000Z" }, me),
    ).toBe(0);
  });

  it("does not count older pages that are prepended while scrolled up", () => {
    const anchor = { id: "10", created_at: "2026-01-01T10:10:00.000Z" };
    const messages = [
      message("8", "2026-01-01T10:08:00.000Z", other),
      message("9", "2026-01-01T10:09:00.000Z", other),
      message("10", "2026-01-01T10:10:00.000Z", other),
      message("11", "2026-01-01T10:11:00.000Z", other),
    ];

    expect(countUnseenMessages(messages, anchor, me)).toBe(1);
  });

  it("falls back to timestamps when the anchor id was replaced", () => {
    // The anchor was an optimistic `temp-` id that the server replaced.
    const anchor = { id: "temp-9", created_at: "2026-01-01T10:00:00.000Z" };
    const messages = [
      message("1", "2026-01-01T10:00:00.000Z", other),
      message("2", "2026-01-01T10:01:00.000Z", other),
    ];

    expect(countUnseenMessages(messages, anchor, me)).toBe(1);
  });
});
