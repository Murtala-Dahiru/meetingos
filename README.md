# MeetingOS

One workspace for teams whose work happens in conversations: mail, chat, calendar and booking, video meetings, the people you work with, and what was decided.

**Status: early access, not ready for a public launch.** What works, what doesn't and what is still needed is in [the release certification](docs/RELEASE-CERTIFICATION.md).

| Module | Route | What it is for |
|---|---|---|
| Home | `/home` | What needs you today |
| Inbox | `/inbox` | Mail, follow-ups, snoozing |
| Communicate | `/communicate` | Direct messages, channels, calls, files |
| Calendar | `/calendar` | Events, availability, booking links |
| Meetings | `/meetings` | Rooms, guests, agenda, notes, whiteboard, decisions, actions |
| Intelligence | `/memory` | Questions answered from your own records |
| People | `/people` | One profile for each person, with history and follow-ups |
| Settings | `/settings` | Your account and your organization |

Guests join a meeting (`/meet/…`) or book a time (`/book/…`) without an account.

## Run it

Needs Node 22 or newer (24 is what it is tested with) and a [Supabase](https://supabase.com) project for development only.

```bash
npm ci
cp .env.example .env      # fill in the Supabase part, DATABASE_URL, DIRECT_URL, APP_ENCRYPTION_KEY
npx prisma migrate deploy
npm run dev               # http://localhost:3000
```

Everything else in `.env.example` is optional. A service without credentials is shown as not set up, never imitated. For video, run a local LiveKit server and set `LIVEKIT_*`.

`DEMO_MODE_ENABLED=true` adds a shared sample account to the sign-in page. Never use it in production.

## Check it

```bash
npm run typecheck
npm run lint
npm run test:pure         # no database needed
npm test                  # needs TEST_DATABASE_URL, a throwaway Postgres
npm run check:secrets
npm run check:audit
```

## Documents

| | |
|---|---|
| [FEATURES.md](FEATURES.md) | Every feature, and whether it was proven |
| [PROJECT_ARCHITECTURE.md](PROJECT_ARCHITECTURE.md) | How it is built |
| [DATABASE.md](DATABASE.md) | Tables, access rules, migrations |
| [SECURITY.md](SECURITY.md) | Protection, known gaps, reporting |
| [EMAIL_AND_INTEGRATIONS.md](EMAIL_AND_INTEGRATIONS.md) | Outside services and how to set them up |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Hosting, settings, releasing, going back |
| [OPERATIONS_AND_RECOVERY.md](OPERATIONS_AND_RECOVERY.md) | Monitoring, backups, incidents |
| [TESTING.md](TESTING.md) | The checks and how to run them |
| [RELEASE_NOTES.md](RELEASE_NOTES.md) | What changed |
| [docs/](docs) | Design system, tenancy, scheduling, AI memory, certification |
