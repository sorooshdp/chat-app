# Nexus Chat App

Nexus is a self-hostable real-time chat application for direct and group conversations. It includes authentication, presence, typing indicators, read receipts, message editing, replies, conversation deletion, and a responsive web interface with a collapsible dashboard sidebar.

The whole stack runs on one server with Docker Compose: PostgreSQL, the Express/Socket.IO API, the Next.js frontend, and a Caddy reverse proxy that can provide automatic HTTPS.

## Tech Stack

- **Frontend:** Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4
- **Backend:** Node.js, Express 5, TypeScript, Socket.IO
- **Database:** PostgreSQL 16
- **Authentication:** JWT and bcrypt
- **Deployment:** Docker Compose and Caddy
- **Package manager:** pnpm

## Project Layout

```text
chat-app/
├── backend/            Express API, Socket.IO server, SQL schema
├── frontend/           Next.js application
├── deploy/Caddyfile    Reverse proxy configuration
├── compose.yaml        Full self-hosted stack
└── .env.example        Self-host configuration template
```

## Self-Hosting

### Prerequisites

- Docker Engine 24+ with the Compose plugin
- A server reachable by your users
- Optional: a domain name for automatic HTTPS

### Start the stack

```bash
cp .env.example .env
# Edit POSTGRES_PASSWORD, JWT_SECRET, SITE_ADDRESS, and PUBLIC_URL
docker compose up -d --build
```

Open the address configured in `PUBLIC_URL`.

Generate a strong JWT secret with:

```bash
openssl rand -base64 48
```

### Configuration

| Variable | Required | Purpose |
|---|---|---|
| `SITE_ADDRESS` | Yes | Address Caddy serves. Use a domain for HTTPS or `:80` for plain HTTP. |
| `PUBLIC_URL` | Yes | Exact browser origin used for CORS. Must match the address users open. |
| `POSTGRES_PASSWORD` | Yes | Password for the bundled PostgreSQL database. |
| `JWT_SECRET` | Yes | Signing key for login tokens. Keep it stable across restarts. |
| `HTTP_PORT` | No | Host port for HTTP. Default: `80`. |
| `HTTPS_PORT` | No | Host port for HTTPS. Default: `443`. |
| `POSTGRES_USER` | No | Database user. Default: `nexus`. |
| `POSTGRES_DB` | No | Database name. Default: `nexus`. |
| `NEXT_PUBLIC_API_URL` | No | Only set when the frontend and API use different origins. |

### Domain mode (automatic HTTPS)

Point an `A`/`AAAA` record at the server and set:

```env
SITE_ADDRESS=chat.example.com
PUBLIC_URL=https://chat.example.com
```

Keep `HTTP_PORT` and `HTTPS_PORT` at `80` and `443` so Let's Encrypt can complete the HTTP challenge. Caddy obtains and renews certificates automatically.

### No-domain mode (IP address)

```env
SITE_ADDRESS=:80
PUBLIC_URL=http://203.0.113.10
```

If port 80 is already in use, publish another port and include it in the origin:

```env
HTTP_PORT=8080
PUBLIC_URL=http://203.0.113.10:8080
```

### Operations

| Task | Command |
|---|---|
| View backend logs | `docker compose logs -f backend` |
| Stop the stack | `docker compose down` |
| Stop and delete all data | `docker compose down -v` |
| Update after `git pull` | `docker compose up -d --build` (backend applies pending migrations on startup) |
| Back up the database | `docker compose exec db pg_dump -U nexus nexus > backup.sql` |
| Open a database shell | `docker compose exec db psql -U nexus -d nexus` |

Back up the `pgdata` volume and the `.env` file. Changing `JWT_SECRET` logs everyone out.

## Local Development

Prerequisites: Node.js 22+, pnpm 10+, and Docker (for the local PostgreSQL container).

Install dependencies:

```bash
cd backend
pnpm install

cd ../frontend
pnpm install
```

Start PostgreSQL:

```bash
cd backend
pnpm db:up
```

Create `backend/.env`:

```env
PORT=8080
FRONTEND_URL=http://localhost:3000
DATABASE_URL=postgresql://nexus:nexus_password@localhost:5432/nexus
DB_SSL=false
JWT_SECRET=replace-with-a-long-random-secret
```

Create `frontend/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:8080
JWT_SECRET=replace-with-the-same-secret-used-by-the-backend
```

Run the backend and frontend in separate terminals:

```bash
cd backend
pnpm dev
```

```bash
cd frontend
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

The frontend uses Turbopack for both `pnpm dev` and `pnpm build`. The backend dev server runs through `tsx watch`, so changes restart without a separate TypeScript compile step.

Useful checks:

```bash
# From backend/ or frontend/
pnpm typecheck
pnpm test
pnpm build
```

## Database Migrations

The backend applies pending SQL migrations automatically at startup and records each applied file in the `schema_migrations` table. Migration files live in `backend/db/migrations/` and run in numeric filename order, each inside its own transaction. `backend/db/init.sql` remains the baseline for fresh Docker volumes; existing databases, including older group-chat schemas, are upgraded safely by the baseline migration.

Apply pending migrations manually from `backend/`:

```bash
pnpm db:migrate
```

In the Docker image, run them with:

```bash
docker compose exec backend node dist/db/migrate-cli.js
```

To add a migration, create the next numbered file (for example `002_add_reactions.sql`). Never edit a migration that has already been applied; add a new one instead. The migration integration test in `backend/src/__tests__/db/migrate.integration.test.ts` runs against PostgreSQL in CI when `MIGRATIONS_TEST_DATABASE_URL` is set.

## Versioning

The app follows [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`). The root `VERSION` file is the single source of truth; `scripts/version.mjs` mirrors it into `backend/package.json` and `frontend/package.json` and `node scripts/version.mjs check` verifies they stay in sync (CI runs the check).

Current version: **0.3.0**

- `PATCH` for backwards-compatible fixes
- `MINOR` for backwards-compatible features (new UI, endpoints, socket events)
- `MAJOR` for breaking changes (existing API payloads, socket events, or required database changes)

Bump the version from the repository root:

```bash
# patch | minor | major, or set an exact version
node scripts/version.mjs bump minor
node scripts/version.mjs set 1.0.0
```

Then commit, tag, and push the release together:

```bash
git add VERSION backend/package.json frontend/package.json
git commit -m "chore(release): v0.3.0"
git tag -a v0.3.0 -m "Nexus v0.3.0"
git push --follow-tags
```

When a release needs a database change, include the SQL file in the repo and apply it before deploying the new version.

Where the version is visible:

- `GET /api/health` and `GET /api/health/ready` return readiness: they run `SELECT 1` with a timeout (`HEALTH_DB_TIMEOUT_MS`, default 2000 ms) and return `{ "status": "ok", "version": "0.3.0", "checks": { "database": "ok" }, ... }`, or HTTP 503 when PostgreSQL is unavailable
- `GET /api/health/live` is liveness only: it returns `{ "status": "ok", "version": "0.3.0", ... }` without touching the database
- The landing page footer shows the frontend version
- `git tag --sort=-v:refname` lists released versions

## Production Notes

- The `caddy` service is the only published entry point. It routes `/api/*` and `/socket.io/*` to the backend and everything else to the frontend.
- Run a single backend replica. Presence and Socket.IO rooms are stored in process memory; scaling out requires a shared store such as the Socket.IO Redis adapter.
- The login token is stored in a JavaScript-readable cookie so the browser can authenticate API and Socket.IO requests. Use HTTPS and avoid untrusted third-party scripts.
- Keep `.env` files out of version control. Only the backend needs the database connection string.
