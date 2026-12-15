import { afterEach, describe, expect, it, vi } from "vitest";
import { getApiBaseUrl, getInternalApiBaseUrl } from "./api-base";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getApiBaseUrl", () => {
  it("uses NEXT_PUBLIC_API_URL when it is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.com");

    expect(getApiBaseUrl()).toBe("https://api.example.com");
  });

  it("strips trailing slashes from the configured URL", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.com/");

    expect(getApiBaseUrl()).toBe("https://api.example.com");
  });

  it("falls back to the page origin when the variable is unset", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "");

    expect(getApiBaseUrl()).toBe(window.location.origin);
  });

  it("treats a whitespace-only value as unset", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "   ");

    expect(getApiBaseUrl()).toBe(window.location.origin);
  });
});

describe("getInternalApiBaseUrl", () => {
  it("prefers INTERNAL_API_URL for server-side calls", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://chat.example.com");
    vi.stubEnv("INTERNAL_API_URL", "http://backend:3000");

    expect(getInternalApiBaseUrl()).toBe("http://backend:3000");
  });

  it("strips trailing slashes from INTERNAL_API_URL", () => {
    vi.stubEnv("INTERNAL_API_URL", "http://backend:3000/");

    expect(getInternalApiBaseUrl()).toBe("http://backend:3000");
  });

  it("falls back to the public base URL when INTERNAL_API_URL is unset", () => {
    vi.stubEnv("INTERNAL_API_URL", "");
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://chat.example.com");

    expect(getInternalApiBaseUrl()).toBe("https://chat.example.com");
  });
});
