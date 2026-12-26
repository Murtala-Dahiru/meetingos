# Deployment

The app runs on Vercel at <https://meetingos-dusky.vercel.app>, with the Supabase project in `eu-west-1`. A push to `master` deploys there. **It doesn't migrate the database**: do that first, or `/api/health` answers 503 with `database-behind` and some screens fail.

## Vercel

- `vercel.json` runs the functions in Dublin (`dub1`), next to the database. In Washington, Vercel's default, every query crossed the ocean.
- A changed setting counts from the next deployment on.
- Set `APP_URL` to the address of the site, without a path. If it is missing or a `localhost` address copied from `.env`, the app uses the one Vercel gave it, and treats a local `LIVEKIT_URL` as no video. `VERCEL` turns on the relay between instances by itself.
- Files over 4.5 MB can't be uploaded to a meeting ([why](PROJECT_ARCHITECTURE.md#known-limits)).
- Nothing calls the scheduled jobs until `CRON_SECRET` is set and [a scheduler](#scheduled-jobs) runs.

## Registration without confirmation emails

For the start, until a mail service is connected:

1. Supabase → Authentication → Sign In / Providers → Email: switch **Confirm email** off.
2. Supabase → Authentication → URL Configuration: Site URL `https://meetingos-dusky.vercel.app`, redirect URL `https://meetingos-dusky.vercel.app/auth/callback**`.

The app needs no change: it reads the setting. New people are signed in at once, and their address counts as **not confirmed** ([what that means](SECURITY.md#addresses-nobody-confirmed)). Limits per address and network slow down mass registration; Supabase → Authentication → Attack Protection offers a CAPTCHA, which the forms don't support yet.

Later: connect a mail service (Resend, for example) as SMTP server in Supabase, set `MAIL_API_KEY` and `MAIL_FROM`, and switch **Confirm email** on again.

## Where it can run

On Vercel, or as a long-running Node process (`npm run build`, `npm start`) behind an HTTPS proxy, **in the same region as the database**. For your own server:

- Several processes need `MULTIPLE_INSTANCES=true`.
- The proxy must allow bodies of 510 MB, must not buffer `text/event-stream`, and must set `X-Forwarded-For`.
- Use a Supabase project of its own for development, preview and production. Shared, tests and previews once used up every database connection.

## Settings

Step by step for each outside service: [docs/PRODUCTION-SERVICE-SETUP.md](docs/PRODUCTION-SERVICE-SETUP.md). `.env.example` lists all. On a public server the app writes a line to its log for each of these that is missing or dangerous:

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

Supabase can be that scheduler: put the same `CRON_SECRET` on Vercel and into `.env`, deploy, then `node scripts/db/schedule-jobs.mjs https://<site>` says what it would change and `--apply` does it. `--status` shows the last answers, `--remove` stops it.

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

A rollback of the real deployment hasn't been tried. Vercel offers it under Deployments → Promote.
