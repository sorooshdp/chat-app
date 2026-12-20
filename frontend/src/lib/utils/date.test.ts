import { describe, expect, it } from "vitest";
import { formatTimestamp } from "./date";

describe("formatTimestamp", () => {
  it("formats a Date as zero-padded 24-hour HH:mm", () => {
    const date = new Date(2025, 0, 1, 9, 5);
    expect(formatTimestamp(date)).toBe("09:05");
  });

  it("formats an ISO string in local time", () => {
    const date = new Date(2025, 0, 1, 14, 30);
    expect(formatTimestamp(date.toISOString())).toBe("14:30");
  });

  it("uses 00 for midnight", () => {
    const date = new Date(2025, 0, 1, 0, 0);
    expect(formatTimestamp(date)).toBe("00:00");
  });

  it("rejects invalid dates", () => {
    expect(() => formatTimestamp("not-a-date")).toThrow(RangeError);
  });
});
