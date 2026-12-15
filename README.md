# Nexus Chat App

Nexus is a real-time chat application with a Next.js frontend, an Express API, PostgreSQL persistence, and Socket.IO events for messaging and presence.

## Stack

- Frontend: Next.js 15 App Router, React 19, TypeScript
- Styling: Tailwind CSS 4 and custom UI components
- Backend: Express 5 and TypeScript
- Database: PostgreSQL (node-postgres / `pg`)
- Authentication: JWT tokens, bcrypt password hashing, and route middleware
- Real-time features: Socket.IO
- Package manager: pnpm

## Features

- Email/password signup and login
- Protected dashboard routes
- Direct and group conversation support
- User search and conversation creation
- Paginated message loading
- Optimistic sending, retry, edit, delete, and reply flows
- Typing indicators and read receipts
- Online presence tracking
- Responsive landing, authentication, and chat interfaces
- Rate limiting on authentication endpoints

## Repository Layout

```text
chat-app/
├── backend/
│   ├── src/
│   │   ├── controllers/       Request handlers
│   │   ├── middlewares/       JWT authentication and request middleware
│   │   ├── routes/            Express API routes
│   │   ├── services/          SQL queries and business rules
│   │   ├── socket/            Socket.IO server and events
│   │   └── types/             Backend database types
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── app/               App Router pages and layouts
│   │   ├── components/        Auth, chat, landing, common, and UI components
│   │   ├── hooks/             Chat state and socket hooks
│   │   ├── lib/               API client, socket client, auth, and types
│   │   └── middleware.ts      JWT route protection
│   ├── public/                Static assets
│   └── package.json
├── ARCHITECTURE.md
├── DEPLOYMENT_SETUP.md
└── README.md
```

## Prerequisites

- Node.js 18 or newer
- pnpm
- Docker (for the local PostgreSQL container) or an existing PostgreSQL 14+ database
- Backend and frontend environment variables configured

## Local Development

Install dependencies independently in each package:

```bash
cd backend
pnpm install

cd ../frontend
pnpm install
```

Start PostgreSQL and create the schema (the schema is applied automatically the first time the container is created):

```bash
cd backend
pnpm db:up
```

Create `backend/.env`:

```env
PORT=8080
FRONTEND_URL=http://localhost:3000
DATABASE_URL=postgresql://nexus:nexus_password@localhost:5432/nexus
# Set DB_SSL=true when connecting to a hosted database that requires TLS
DB_SSL=false
JWT_SECRET=replace-with-a-long-random-secret
```

Create `frontend/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:8080
JWT_SECRET=replace-with-the-same-secret-used-by-the-backend
```

Do not commit either environment file.

Start the backend in one terminal:

```bash
cd backend
pnpm dev
```

Start the frontend in another terminal:

```bash
cd frontend
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

## Frontend Scripts

Run these commands from `frontend/`:

| Command | Purpose |
|---|---|
| `pnpm dev` | Start the Next.js development server |
| `pnpm build` | Create a production build |
| `pnpm start` | Serve the production build |
| `pnpm typecheck` | Run TypeScript without emitting files |
| `pnpm test` | Run Vitest in watch mode |
| `pnpm test:coverage` | Run Vitest with coverage |
| `pnpm lint` | Run the configured Next.js lint command |

## Backend Scripts

Run these commands from `backend/`:

| Command | Purpose |
|---|---|
| `pnpm dev` | Run the TypeScript server with ts-node |
| `pnpm build` | Compile TypeScript to `dist/` |
| `pnpm start` | Run the compiled server |
| `pnpm watch` | Watch TypeScript compilation |
| `pnpm typecheck` | Run TypeScript without emitting files |
| `pnpm test` | Run Jest tests |
| `pnpm test:watch` | Run Jest in watch mode |
| `pnpm test:coverage` | Run Jest with coverage |
| `pnpm clean` | Remove the backend `dist/` directory |
| `pnpm db:up` | Start the local PostgreSQL container |
| `pnpm db:down` | Stop the local PostgreSQL container |
| `pnpm db:init` | Re-apply `db/init.sql` to the local container |

## Application Routes

### Frontend pages

- `/` - Landing page
- `/login` - Login form
- `/signup` - Signup flow
- `/dashboard` - Protected chat dashboard
- `/contact` - Contact page
- `/privacy` - Privacy policy
- `/terms` - Terms of service

The middleware protects `/dashboard` and redirects authenticated users away from `/login` and `/signup`.

### Backend HTTP API

All protected endpoints require an `Authorization: Bearer <token>` header.

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Backend health check |
| `POST` | `/api/auth/signup` | Create an account and return a JWT |
| `POST` | `/api/auth/login` | Authenticate and return a JWT |
| `POST` | `/api/auth/verify` | Verify a JWT |
| `GET` | `/api/conversations` | List the current user's conversations |
| `GET` | `/api/conversations/:conversationId` | Fetch one conversation |
| `POST` | `/api/conversations` | Create a direct or group conversation |
| `GET` | `/api/users/search?q=...` | Search users |
| `GET` | `/api/messages/:conversationId` | Fetch paginated messages |
| `POST` | `/api/messages/:conversationId` | Send a message |
| `PUT` | `/api/messages/:conversationId/:messageId` | Edit a message |
| `DELETE` | `/api/messages/:conversationId/:messageId` | Soft-delete a message |

Authentication is rate-limited by IP by default to five login attempts per 15 minutes and three signups per hour. The limits can be changed with `AUTH_RATE_LIMIT_MAX` and `SIGNUP_RATE_LIMIT_MAX`.

## Real-Time Events

The browser connects to the backend through Socket.IO using the JWT from the auth cookie.

Client-to-server events:

- `join:conversation` with `{ conversationId }`
- `leave:conversation` with `{ conversationId }`
- `conversation:markRead` with `{ conversationId }`
- `typing:start` and `typing:stop` with `{ conversationId }`

Server-to-client events:

- `message:new`
- `message:update`
- `message:delete`
- `conversation:update`
- `conversation:new`
- `typing:start` and `typing:stop`
- `messages:read`
- `presence:online`, `presence:offline`, and `presence:list`

The client remembers joined conversation rooms and re-joins them after a socket reconnect. The message hook also handles optimistic messages and deduplicates socket/API delivery races.

## Authentication Notes

The backend signs JWTs containing the user ID and email. The frontend stores the token in a browser cookie named `token` with `SameSite=Lax`; it is not an HTTP-only cookie because the client reads it to authenticate Socket.IO and API requests. Use HTTPS in production so the `Secure` flag is applied.

## Deployment

The documented deployment targets are Vercel for the frontend and Render for the backend. See [DEPLOYMENT_SETUP.md](DEPLOYMENT_SETUP.md) for provider configuration and troubleshooting.

Typical production variables are:

- Render: `FRONTEND_URL`, `DATABASE_URL`, `JWT_SECRET`, and optionally `PORT`, `DB_SSL`, and `DB_SSL_REJECT_UNAUTHORIZED`
- Vercel: `NEXT_PUBLIC_API_URL` and `JWT_SECRET`

Configure CORS with the exact deployed frontend URL. Multiple frontend origins can be separated by commas.

## Self-Hosting with Docker

The whole stack — frontend, API, PostgreSQL, and a Caddy reverse proxy — runs on one machine with Docker Compose. No cloud service is required.

Prerequisites: Docker Engine 24+ with the Compose plugin, and a host your friends can reach.

```bash
cp .env.example .env
# edit POSTGRES_PASSWORD, JWT_SECRET, SITE_ADDRESS, and PUBLIC_URL
docker compose up -d --build
```

Then open the address in `PUBLIC_URL`.

### Domain mode (automatic HTTPS)

Point an `A`/`AAAA` record at the server and set:

```env
SITE_ADDRESS=chat.example.com
PUBLIC_URL=https://chat.example.com
```

Keep `HTTP_PORT`/`HTTPS_PORT` at `80`/`443` so Let's Encrypt can complete the HTTP challenge. Caddy obtains and renews the certificate automatically.

### No-domain mode (IP address)

```env
SITE_ADDRESS=:80
PUBLIC_URL=http://203.0.113.10
```

Open `http://203.0.113.10`. If port 80 is already in use, publish another port and include it in the origin:

```env
HTTP_PORT=8080
PUBLIC_URL=http://203.0.113.10:8080
```

### How the stack fits together

- `caddy` is the only published service. It terminates TLS in domain mode and routes `/api/*` and `/socket.io/*` to the backend, everything else to the frontend.
- Both modes are same-origin, so the frontend image contains no deployment URL and works without rebuilding per domain. Set `NEXT_PUBLIC_API_URL` only when the API lives on a different origin.
- `frontend` and `backend` talk over the Compose network and are not exposed directly, so the browser only ever sees the proxy.
- `db` stores data in the `pgdata` volume and applies `backend/db/init.sql` the first time the volume is created. Later schema changes need a migration.

### Operations

| Task | Command |
|---|---|
| Follow logs | `docker compose logs -f backend` |
| Stop the stack | `docker compose down` |
| Stop and delete all data | `docker compose down -v` |
| Update after `git pull` | `docker compose up -d --build` |
| Back up the database | `docker compose exec db pg_dump -U nexus nexus > backup.sql` |
| Open a database shell | `docker compose exec db psql -U nexus -d nexus` |

Keep `JWT_SECRET` stable across restarts and back up both the `pgdata` volume and the `.env` file.

### Known limitations

- **Run one backend replica.** Online presence and Socket.IO conversation rooms are kept in the backend process's memory. A second replica would not see the first one's sockets or presence; scaling out needs a shared store such as the Socket.IO Redis adapter.
- **The login token is stored in a JavaScript-readable cookie.** The current client auth and Socket.IO handshake depend on reading it from page scripts, so any XSS bug could steal a session. Prefer HTTPS (Caddy does this automatically in domain mode) and avoid untrusted third-party scripts. Moving to an `httpOnly` cookie requires a CSRF strategy and a different Socket.IO authentication flow.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) - Detailed architecture and data-flow notes
- [DEPLOYMENT_SETUP.md](DEPLOYMENT_SETUP.md) - Vercel and Render setup

## Security Basics

- Keep `.env` and `.env.local` files out of version control.
- Keep the database connection string on the backend only.
- Use a strong, stable `JWT_SECRET` in each deployed environment.
- Configure `FRONTEND_URL` narrowly instead of allowing arbitrary origins.
- Treat client-side JWT cookies as readable by JavaScript and protect production traffic with HTTPS.
