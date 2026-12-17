# Nexus Chat App

Nexus is a self-hostable real-time chat application for direct and group conversations. It includes authentication, presence, typing indicators, read receipts, message editing, replies, and a responsive web interface.

The whole stack runs on one server with Docker Compose: PostgreSQL, the Express/Socket.IO API, the Next.js frontend, and a Caddy reverse proxy that can provide automatic HTTPS.

## Tech Stack

- **Frontend:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4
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
| Update after `git pull` | `docker compose up -d --build` |
| Back up the database | `docker compose exec db pg_dump -U nexus nexus > backup.sql` |
| Open a database shell | `docker compose exec db psql -U nexus -d nexus` |

Back up the `pgdata` volume and the `.env` file. Changing `JWT_SECRET` logs everyone out.

## Local Development

Prerequisites: Node.js 20+, pnpm 10+, and Docker (for the local PostgreSQL container).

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

Useful checks:

```bash
# From backend/ or frontend/
pnpm typecheck
pnpm test
pnpm build
```

## Production Notes

- The `caddy` service is the only published entry point. It routes `/api/*` and `/socket.io/*` to the backend and everything else to the frontend.
- Run a single backend replica. Presence and Socket.IO rooms are stored in process memory; scaling out requires a shared store such as the Socket.IO Redis adapter.
- The login token is stored in a JavaScript-readable cookie so the browser can authenticate API and Socket.IO requests. Use HTTPS and avoid untrusted third-party scripts.
- Keep `.env` files out of version control. Only the backend needs the database connection string.
