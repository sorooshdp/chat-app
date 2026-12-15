function trimTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Base URL for browser-side API and Socket.IO requests.
 *
 * When `NEXT_PUBLIC_API_URL` is not set, the page's own origin is used. A
 * self-hosted deployment behind a reverse proxy (Caddy routes `/api` and
 * `/socket.io` to the backend) therefore works on any domain, HTTP or HTTPS,
 * without rebuilding the frontend.
 */
export function getApiBaseUrl(): string {
  const configured = process.env["NEXT_PUBLIC_API_URL"]?.trim();
  if (configured) return trimTrailingSlashes(configured);
  if (typeof window !== "undefined") return window.location.origin;
  return "http://localhost:3000";
}

/**
 * Base URL for server-side fetches (Server Components, route handlers).
 *
 * There is no browser origin here, and inside a container the public hostname
 * may not resolve or loop back to the proxy, so this prefers `INTERNAL_API_URL`
 * (for example `http://backend:3000` in Docker Compose) and otherwise falls
 * back to the public base URL.
 */
export function getInternalApiBaseUrl(): string {
  const internal = process.env["INTERNAL_API_URL"]?.trim();
  if (internal) return trimTrailingSlashes(internal);
  return getApiBaseUrl();
}
