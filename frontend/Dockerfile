# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Build stage.
#
# NEXT_PUBLIC_API_URL is optional and inlined by Next.js at build time. Leave
# it empty (the default) when the frontend is served from the same origin as
# the API (the bundled reverse proxy does that), so the app works on any
# domain without rebuilding.
#
# JWT_SECRET is intentionally NOT a build argument: the proxy bundle reads
# it from the environment at runtime, so the secret stays out of the image.
# ---------------------------------------------------------------------------
FROM node:22-alpine AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.2.0 --activate \
  && pnpm config set store-dir /pnpm/store
WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile

COPY . .

ARG NEXT_PUBLIC_API_URL=""
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

RUN --mount=type=cache,id=next-cache,target=/app/.next/cache \
  pnpm run build

# ---------------------------------------------------------------------------
# Runtime image: the self-contained standalone server plus static assets.
# ---------------------------------------------------------------------------
FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app

COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/ > /dev/null || exit 1

CMD ["node", "server.js"]
