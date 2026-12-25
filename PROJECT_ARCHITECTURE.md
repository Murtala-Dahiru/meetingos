# Architecture

```
Browser ── HTTPS ──> Next.js server ──> Prisma ──> Postgres (Supabase)
   │                      ├──> Supabase Auth, Storage, Realtime (send)
   │                      └──> LiveKit API, mail, Google, Microsoft, Zoom, AI provider
   ├── WebSocket ──> Supabase Realtime   chat, calls, presence
   ├── WebRTC ─────> LiveKit             sound, video, signals in a meeting
   └── SSE ────────> Next.js server      the meeting workspace
```

The browser never queries tables. Every read and write goes through the server, which checks the session, the organization and the record.

## Stack

Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind 4, Radix, Prisma 6, Zod 4, Postgres 17, Vitest 5.

## Where things are

| Folder | |
|---|---|
| `src/app/(marketing)`, `(auth)`, `onboarding` | Public site, sign-in, setup |
| `src/app/(app)` | The signed-in app |
| `src/app/meet`, `book`, `invite` | Pages for people without an account |
| `src/app/api` | Route handlers |
| `src/proxy.ts` | Runs before every page: session refresh, access to routes, content security policy |
| `src/components/<module>` | Interface of each module; `ui` holds the shared parts |
| `src/lib/server/<module>` | What the server does; never sent to the browser |
| `src/lib/<module>` | Models and rules used on both sides |
| `prisma` | Schema and migrations |
| `scripts/db`, `e2e`, `load` | Database tools, browser checks, load tests |

## Decisions worth knowing

- **Session.** A Supabase JWT in HttpOnly cookies. Its signature is checked locally, and each request also checks that the session still exists and that two-step sign-in is complete, so signing out elsewhere works at once.
- **Tenancy.** Organization data belongs to an organization, private data (mailboxes, contacts, preferences) to a person. The active organization is a cookie that is checked against the membership on every request. See [docs/TENANCY-ARCHITECTURE.md](docs/TENANCY-ARCHITECTURE.md).
- **Who may see a meeting** is decided in one place, `src/lib/server/meetings/authorization.ts`. Lists look up a person's own invitations by index (`invited-to.ts`) instead of testing every meeting.
- **Addresses are compared exactly.** Prisma's case-insensitive filter is a pattern match in which `_` and `%` stand for anything. Never use it for an email address; use lower case and equality. For names use `sameName()`.
- **Time.** Stored in UTC. Every screen shows it with `src/lib/display-clock.ts`: the account's time zone, or the device's for guests. Don't call `toLocaleString` elsewhere.
- **Files** are in private buckets and pass through the server after an access check. Files over 40 MB are stored in parts.
- **Jobs** are three routes a scheduler calls each minute. Work is claimed in the database, so two overlapping calls don't do it twice.
- **Secrets of connected accounts** are stored encrypted (AES-256-GCM) with `APP_ENCRYPTION_KEY`.
- **AI** answers only from records the asking person may see, and cites them. Without a provider it says so.

## Known limits

- **Several server processes.** The meeting workspace passes its news through memory (`workspace-bus.ts`). On Vercel, or with `MULTIPLE_INSTANCES=true`, `workspace-relay.ts` also sends it, encrypted, through Supabase Realtime to the other instances. Proven with two servers, not under load.
- **Uploads on Vercel.** Functions there take bodies up to 4.5 MB. Meeting documents (up to 25 MB) and recordings (up to 500 MB) go through one, so larger ones are refused. Chat files go straight to storage and aren't affected.
- **Keep the database close.** Opening a page takes many short queries, one after another. In the same region pages are ready in under a second; across 130 ms they took 1 to 4 seconds, and an open meeting up to 20.
- Home, Inbox and Calendar ask again at intervals; only Communicate and meetings are live.
