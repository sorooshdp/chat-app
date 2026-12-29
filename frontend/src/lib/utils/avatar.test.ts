import { describe, expect, it } from "vitest";
import {
  MAX_AVATAR_FILE_BYTES,
  fileToAvatarDataUrl,
  getAvatarInitial,
  validateAvatarFile,
  validateAvatarUrlInput,
} from "@/lib/utils/avatar";

describe("validateAvatarUrlInput", () => {
  it("accepts empty values so the avatar can be cleared", () => {
    expect(validateAvatarUrlInput("   ")).toBeNull();
  });

  it("accepts http and https URLs", () => {
    expect(validateAvatarUrlInput("https://example.com/avatar.png")).toBeNull();
    expect(validateAvatarUrlInput("http://example.com/a.jpg")).toBeNull();
  });

  it("rejects malformed, non-http, and overly long URLs", () => {
    expect(validateAvatarUrlInput("not a url")).toContain("valid image URL");
    expect(validateAvatarUrlInput("ftp://example.com/a.png")).toContain("http://");
    expect(validateAvatarUrlInput("javascript:alert(1)")).toContain("http://");
    expect(
      validateAvatarUrlInput("https://example.com/" + "a".repeat(2048)),
    ).toContain("2048");
  });
});

describe("validateAvatarFile", () => {
  it("accepts supported image formats under the size limit", () => {
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif"]) {
      expect(validateAvatarFile({ type, size: 1024 })).toBeNull();
    }
  });

  it("rejects unsupported formats and oversized files", () => {
    expect(validateAvatarFile({ type: "image/svg+xml", size: 1024 })).toContain(
      "PNG, JPEG, WebP, or GIF",
    );
    expect(
      validateAvatarFile({ type: "image/png", size: MAX_AVATAR_FILE_BYTES + 1 }),
    ).toContain("5 MB");
  });
});

describe("fileToAvatarDataUrl", () => {
  it("rejects invalid files before trying to read them", async () => {
    const svg = new File(["<svg></svg>"], "avatar.svg", { type: "image/svg+xml" });
    await expect(fileToAvatarDataUrl(svg)).rejects.toThrow(
      "PNG, JPEG, WebP, or GIF",
    );

    const big = new File([new Uint8Array(MAX_AVATAR_FILE_BYTES + 1)], "big.png", {
      type: "image/png",
    });
    await expect(fileToAvatarDataUrl(big)).rejects.toThrow("5 MB");
  });
});

describe("getAvatarInitial", () => {
  it("uses the display name first, then email, then a fallback", () => {
    expect(getAvatarInitial("ada", "a@example.com")).toBe("A");
    expect(getAvatarInitial("   ", "bob@example.com")).toBe("B");
    expect(getAvatarInitial(null, null)).toBe("U");
  });
});
