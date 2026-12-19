# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Build stage: install every dependency and compile TypeScript to dist/.
# ---------------------------------------------------------------------------
FROM node:20-alpine AS build
RUN corepack enable && corepack prepare pnpm@10.2.0 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.json ./
COPY src ./src
RUN pnpm run build

# ---------------------------------------------------------------------------
# Runtime dependencies only. Kept in its own stage so dev dependencies never
# reach the final image.
# ---------------------------------------------------------------------------
FROM node:20-alpine AS prod-deps
RUN corepack enable && corepack prepare pnpm@10.2.0 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

# ---------------------------------------------------------------------------
# Runtime image.
# ---------------------------------------------------------------------------
FROM node:20-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health/ready > /dev/null || exit 1

CMD ["node", "dist/index.js"]
