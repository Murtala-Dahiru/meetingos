# Operations and recovery

Whoever runs MeetingOS must fill in names for: person on call, owner of the Supabase project, owner of the domain. None are set.

## Watching it

| What | How |
|---|---|
| Is it up | `GET /api/health`: 200, or 503 when the database doesn't answer |
| Errors | One line of JSON for each in the server log, with a reference the person also sees. New kinds are posted to `ALERT_WEBHOOK_URL` |
| Jobs | The three cron routes answer 500 if a part failed |
| Database | `node scripts/db/health.mjs`; Supabase → Reports |
| Accounts and admin changes | `AuditEvent` |

Raise an alarm when health fails twice, a job fails three times in a row, errors pass 1 % of requests, database connections pass 80 %, or disk passes 80 %. An outside uptime check and a log service still have to be chosen.

## Backups

| | Contains | State |
|---|---|---|
| Supabase backups | Everything in Postgres, accounts included | Depends on the plan. **Must be checked in the dashboard** |
| `scripts/db/backup.mjs` | The app's tables and the ids of accounts. Not passwords, sessions or files | Rehearsed 24 December 2026 |
| Files in Storage | – | **No backup** |

The rehearsal: backup in 35 s over a distance of 130 ms, restore of 234 rows with five newer migrations in 11 s, every row equal, all 158 foreign keys valid. It was a small database and a temporary one. **A full recovery of production, with accounts and files, has never been done.**

Targets to agree on, not yet reached: lose at most 1 hour of data (needs point-in-time recovery, a paid option at Supabase) and be back within 4 hours.

Backup folders contain private messages. Keep them encrypted and off shared drives.

## Restoring

1. Stop the app, so nobody writes.
2. Prefer Supabase's own restore, into a new project. Never write over the damaged one before it has been looked at.
3. With our own copy instead: new project, apply the migrations named in `manifest.json`, bring back accounts with the same ids, then `RESTORE_URL=… node scripts/db/restore.mjs <folder> --into`. It refuses a database that holds something.
4. `node scripts/db/health.mjs`, point the app at it, check sign-in, a meeting, a message.
5. If only our own copy was used, everybody has to reset their password.

## Incidents

For each: write down the time, name one person in charge, tell people what is known, and write up the cause afterwards.

**Security incident.** Keep the logs. Close the way in: replace the secret at its provider, end sessions (`DELETE FROM auth.sessions` ends all of them; get a second person's agreement), or stop the app. Find out from `AuditEvent` and the logs what was reached. Then follow *Data exposure*.

**Data exposure.** Stop it first. Establish whose data, which kinds, since when. Ask a lawyer at once: some laws give 72 hours to report. Tell the people affected in plain words.

**Database outage.** `/api/health` says 503. Look at Supabase's status page and at connections ("remaining connection slots"). Stop previews and tests using the same project; lower `connection_limit`. Pages show a retry notice, and nothing is lost that was confirmed as saved.

**Email outage.** Look at the provider's status and at the domain's records. Booking messages wait in the database and are tried again. Links for invitations can be copied and shared by hand.

**Meetings don't connect.** Check LiveKit's status, `LIVEKIT_URL`, TURN and the clock of the server (tokens expire). Agenda, notes and chat of the meeting go on without LiveKit. Offer another call service for the day.

**Failed deployment.** Start the previous build. Don't undo migrations. See [DEPLOYMENT.md](DEPLOYMENT.md#going-back).

## Replacing a secret

| Secret | What happens |
|---|---|
| `SUPABASE_SECRET_KEY`, database password | Change at Supabase, then in the app, restart |
| `LIVEKIT_API_SECRET` | Calls running at that moment can't be rejoined |
| `CRON_SECRET` | Change in the scheduler too |
| `APP_ENCRYPTION_KEY` | Every connected mailbox and calendar has to be connected again |
