import { beforeEach, describe, expect, it } from "vitest";
import { getCurrentUserId } from "./auth";

function base64Url(value: string): string {
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function makeToken(payload: Record<string, unknown>): string {
  return [base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" })), base64Url(JSON.stringify(payload)), "sig"]
    .join(".");
}

function setToken(token: string): void {
  document.cookie = `token=${token}; Path=/`;
}

describe("getCurrentUserId", () => {
  beforeEach(() => {
    document.cookie = "token=; Path=/; Max-Age=0";
  });

  it("returns the id claim when it is a number", () => {
    setToken(makeToken({ id: 10, email: "ada@example.com" }));

    expect(getCurrentUserId()).toBe(10);
  });

  it("coerces a string id claim, as issued while ids were bigint", () => {
    setToken(makeToken({ id: "10", email: "ada@example.com" }));

    expect(getCurrentUserId()).toBe(10);
  });

  it("throws when there is no token cookie", () => {
    expect(() => getCurrentUserId()).toThrow("No authentication token found");
  });

  it("throws for an expired token", () => {
    setToken(makeToken({ id: 10, email: "ada@example.com", exp: Math.floor(Date.now() / 1000) - 60 }));

    expect(() => getCurrentUserId()).toThrow("Failed to decode JWT token");
  });

  it("throws when the id claim is not a positive integer", () => {
    for (const id of ["abc", 0, -1, 1.5, null]) {
      setToken(makeToken({ id, email: "ada@example.com" }));
      expect(() => getCurrentUserId()).toThrow("Failed to decode JWT token");
    }
  });

  it("throws for a malformed token", () => {
    setToken("not-a-jwt");

    expect(() => getCurrentUserId()).toThrow("Failed to decode JWT token");
  });
});
