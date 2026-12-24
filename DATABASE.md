# Database

Postgres 17 on Supabase, through Prisma. The schema is `prisma/schema.prisma`: 128 tables.

| Group | Main tables |
|---|---|
| Accounts | `User`, `AccountPreference`, `SchedulingPreference`, `Notification` |
| Organizations | `Organization`, `Membership`, `OrganizationInvitation`, `AuditEvent` |
| Inbox | connected mailboxes, conversations, messages, drafts, follow-ups |
| Communicate | conversations, members, messages, files, calls, push subscriptions |
| Calendar and booking | `CalendarEvent`, attendees, reminders, booking links, `Booking` |
| Meetings | `MeetingRecord` and about 30 tables below it |
| People | `Contact`, identities, organizations, notes, tags, merges |
| Intelligence | conversations, memory index, usage |

Accounts themselves (address, password, sessions) are in Supabase's `auth` schema. A trigger makes the `User` row and the personal workspace.

## Access rules

- Row Level Security is on for every table.
- The roles that browsers can use have no right to insert, update or delete anything, and may read only a few tables, limited to their own rows.
- Triggers refuse an owner who isn't a member of the row's organization, and links between two organizations, even if the server code has a fault.
- The server connects with its own role. RLS doesn't limit that role, so its own checks decide; they are what the tests try to get around.

## Migrations

In `prisma/migrations`, applied with `npx prisma migrate deploy`. They only go forward: Prisma has no way back, so a change that removes something needs a backup and a written plan first.

```bash
node scripts/db/verify-migrations.mjs   # builds an empty database and checks tables, RLS and rules
node scripts/db/backup.mjs              # read-only copy to backups/ (never committed)
node scripts/db/restore.mjs <folder>    # rehearsal: restores it in a temporary database and applies newer migrations
node scripts/db/health.mjs              # reads the state of a database
```

**State on 24 December 2026:** the shared Supabase project has 11 of 16 migrations. Waiting: `unified_identity`, `guest_meetings`, `public_booking`, `settings`, `foreign_key_indexes`. All only add. They ran on a restored copy of the real data with every row kept. The current code needs them, so apply them before starting it on that database.

## Connections

- `DATABASE_URL`: transaction pooler, for the app. `connection_limit` × servers must stay below the pooler's size.
- `DIRECT_URL`: session pooler, for migrations and tools.

## Time zone

The database must run in UTC, as Supabase does. Times are stored without a zone, and SQL that uses `now()` is off by the difference otherwise. Check with `SHOW timezone`.

## Rules for new queries

- Start from the person or the organization, and use an index. Try it on the load-test data (`scripts/load`), not on ten rows.
- Bound every list.
- Give each new foreign key on a growing table an index.
