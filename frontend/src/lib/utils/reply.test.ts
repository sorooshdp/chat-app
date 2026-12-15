import { describe, it, expect } from "vitest";
import { DELETED_REPLY_CONTENT, resolveReplyPreview, type ReplyTarget } from "@/lib/utils/reply";

function byId(entries: Array<[string, ReplyTarget]>): Map<string, ReplyTarget> {
  return new Map(entries);
}

describe("resolveReplyPreview", () => {
  it("uses the embedded parent preview when the server sends one", () => {
    const preview = resolveReplyPreview(
      {
        reply_to: { content: "original text", sender: { name: "Alice" } },
        reply_to_id: "7",
      },
      byId([]),
    );

    expect(preview).toEqual({ senderName: "Alice", content: "original text" });
  });

  it("prefers the loaded parent so an edited quote stays current", () => {
    const preview = resolveReplyPreview(
      {
        reply_to: { content: "stale snapshot", sender: { name: "Alice" } },
        reply_to_id: "7",
      },
      byId([["7", { content: "edited text", sender: { name: "Alice" } }]]),
    );

    expect(preview).toEqual({ senderName: "Alice", content: "edited text" });
  });

  it("resolves the parent from the loaded messages when only the id is present", () => {
    const preview = resolveReplyPreview(
      { reply_to: null, reply_to_id: "7" },
      byId([["7", { content: "original text", sender: { name: "Alice" } }]]),
    );

    expect(preview).toEqual({ senderName: "Alice", content: "original text" });
  });

  it("returns null when the message is not a reply", () => {
    expect(resolveReplyPreview({ reply_to: null, reply_to_id: null }, byId([]))).toBeNull();
  });

  it("returns null when the parent has not been loaded yet", () => {
    expect(resolveReplyPreview({ reply_to_id: "999" }, byId([]))).toBeNull();
  });

  it("marks the preview when the parent message was deleted", () => {
    const preview = resolveReplyPreview(
      { reply_to_id: "7" },
      byId([["7", { content: "", sender: { name: "Alice" }, is_deleted: true }]]),
    );

    expect(preview).toEqual({ senderName: "Alice", content: DELETED_REPLY_CONTENT });
  });

  it("tolerates a null parent content", () => {
    const preview = resolveReplyPreview(
      { reply_to: { content: null, sender: { name: null } } },
      byId([]),
    );

    expect(preview).toEqual({ senderName: null, content: "" });
  });
});
