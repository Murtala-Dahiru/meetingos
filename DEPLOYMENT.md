# Deployment

No preview or production deployment exists yet. Nothing in this repository deploys by itself; CI only checks.

## Where it can run

One long-running Node process (`npm run build`, `npm start`) behind an HTTPS proxy, **in the same region as the database**.

- One process only, for now ([why](PROJECT_ARCHITECTURE.md#known-limits)).
- The proxy must allow bodies of 510 MB, must not buffer `text/event-stream`, and must set `X-Forwarded-For`.
- Use a Supabase project of its own for development, preview and production. Shared, tests and previews once used up every database connection.

## Settings

`.env.example` lists all. On a public server the app writes a line to its log for each of these that is missing or dangerous:

| Setting | |
|---|---|
| `APP_URL` | Public https address. Also add it in Supabase → Authentication → URL Configuration |
| `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_*`, `NEXT_PUBLIC_SUPABASE_*` | `NEXT_PUBLIC_*` and `LIVEKIT_URL` are needed at build time too |
| `APP_ENCRYPTION_KEY` | 32 random bytes, base64. Keep a second copy somewhere safe: without it, connected accounts must be connected again |
| `CRON_SECRET` | Long random value |
| `TRUSTED_PROXY_HOPS` | Number of your own proxies. Too low: everybody shares one limit. Too high: addresses can be forged |
| `LIVEKIT_*` | A public server with TURN |
| `MAIL_API_KEY`, `MAIL_FROM`, `SUPPORT_EMAIL` | |
| `ALERT_WEBHOOK_URL` | Where new kinds of errors are posted |
| `DEMO_MODE_ENABLED` | `false` |

## Scheduled jobs

Every minute, with `Authorization: Bearer <CRON_SECRET>`: `/api/inbox/cron`, `/api/calendar/cron`, `/api/communicate/cron`. They answer 200, or 500 if a part failed; let the scheduler raise an alarm for that.

## Release checklist

1. CI is green on the commit.
2. `node scripts/db/backup.mjs`, then `node scripts/db/restore.mjs <folder>`, which also tries the new migrations on that copy.
3. On preview: migrate, start, run the checks in [TESTING.md](TESTING.md).
4. A person approves production.
5. `npx prisma migrate deploy` on production, **before** the new code starts.
6. Start the build. Check `/api/health`, sign in, open a meeting, send a message.
7. Watch the errors for an hour.

## Going back

- **Code:** start the previous build. Migrations here only add, so an older build keeps working.
- **A migration that failed:** fix the cause, then `npx prisma migrate resolve --rolled-back <name>` and deploy again.
- **Damaged data:** see [OPERATIONS_AND_RECOVERY.md](OPERATIONS_AND_RECOVERY.md).

A rollback of a real deployment hasn't been tried, because there is none.
