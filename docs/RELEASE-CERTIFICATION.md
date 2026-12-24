# Release certification

MeetingOS 0.1.0, 24 December 2026. An internal check, done on one Windows laptop with one shared Supabase project.

## Decision: NOT READY FOR PUBLIC LAUNCH

The software is sound enough to go to a preview environment. A public launch is blocked by things outside the code: there is no hosting, no domain, no mail service, no public video server, and the shared database lacks five migrations. A small, invited group can follow once the first five points below are done and checked.

**Needed before anybody outside uses it**

1. Separate Supabase projects for preview and production, all 16 migrations applied. On the existing database only after a fresh backup and the owner's approval.
2. A host for one long-running process in the database's region, with a domain and HTTPS.
3. A mail service for Supabase Auth and for MeetingOS, with SPF, DKIM and DMARC.
4. A public LiveKit server with TURN, tried by people on different networks.
5. `CRON_SECRET` and a scheduler; `SUPPORT_EMAIL`; an alarm that reaches a person; new keys in place of any that were ever shared in a chat.
6. Backups confirmed in Supabase, a backup of files, and one full recovery exercise.
7. Privacy notice and terms completed by a lawyer.

**Needed before a public launch as well:** an outside penetration test, tests on iPhone, Safari and Android, a load test on the real host, more than one server process, and Google's review if Gmail is offered.

## Gates

| Gate | Result | Evidence |
|---|---|---|
| 1 Functionality | CONDITIONAL | Core journeys pass. AI, mail providers, Zoom and push never met the real service |
| 2 Database | CONDITIONAL | 16 migrations build a correct database, and ran on a copy of the real data. Five wait on the shared project |
| 3 Email | BLOCKED | No provider, no domain |
| 4 Security | CONDITIONAL | No open critical or high finding. Two high ones repaired. No outside test; two-step sign-in can't be required |
| 5 Integrations | BLOCKED | No credentials except Supabase and a local LiveKit |
| 6 Visual quality | PASS | All main pages opened and looked at, phone and desktop. Real phones are not covered |
| 7 Performance | CONDITIONAL | Fast next to the database; measured on a laptop only |
| 8 Recovery | CONDITIONAL | Restore of our own copy rehearsed. Accounts, files and Supabase's backups not |
| 9 Engineering | PASS | 711 of 711 tests, clean types, lint and build |
| 10 Release | BLOCKED | Nothing to deploy to; rollback never tried |

## Journeys

| Journey | Result |
|---|---|
| New user, returning user, recovery of an account | Passed. Mail delivery not covered |
| Organization, security, settings | Passed |
| Public booking | Passed without email |
| Meeting with a guest | Passed in Chrome and Edge on one computer |
| People | Passed |
| Communication, calendar | Covered by tests on a real database and by the page review; not repeated as one browser run in this check |
| Meeting intelligence | Blocked: no AI provider. Its "not set up" state is correct |

Details are in [TESTING.md](../TESTING.md), the state of each module in [FEATURES.md](../FEATURES.md).

## Performance: what was measured

One Node process and Postgres on the same laptop (4 cores, 8 GB), with 20,000 people, 1,000 organizations, 80,000 meetings and 200,000 messages. Sending through Realtime was replaced by a stand-in.

| Callers at once | Requests a second | p50 | p95 | p99 | Errors |
|---|---|---|---|---|---|
| 1 | 48 | 16 ms | 50 ms | 63 ms | 0 |
| 10 | 69 | 133 ms | 254 ms | 300 ms | 0 |
| 25 | 75 | 320 ms | 538 ms | 606 ms | 0 |
| 50 | 73 | 702 ms | 1,076 ms | 1,144 ms | 0 |
| 100 | 74 | 1,470 ms | 2,016 ms | 2,142 ms | 0 |

The limit was one processor core in Node; the database had 1 to 4 busy connections. Memory stayed under 562 MB.

- App pages, database on the same computer: ready in 0.15 to 0.8 s.
- Start page: largest paint 0.24 s on a desktop, 1.6 s on a slow phone.
- **Database 130 ms away: pages took 1 to 4 s, an open meeting 11 to 20 s.** The app has to run in the database's region.

## Capacity: a projection, not a measurement

Assumes one request from each active person every 20 seconds. Only the first row is near anything measured.

| Active at once | What it takes |
|---|---|
| 1,000 (about 50 requests a second) | One good server might do, with little to spare. Two are better, which needs the step below |
| 10,000 | Workspace news through Realtime or Redis; about 10 to 15 processes; a bigger connection pool; a CDN; media on LiveKit Cloud or a cluster |
| 100,000 | Read replicas; a real job queue in place of cron routes; messages and audit rows in partitions; a cache for lists; a contract for Realtime |
| 1 million | Organizations divided over several databases; separate services for chat and meetings; several regions |
| 10 million | A different system for messages and presence, and teams to run it |
| 101 million registered | Mostly storage and sign-in: possible with divided databases if few are active at once |
| 101 million at once | Far outside this design. Not tested, not claimed |

## Accepted for now

- One server process ([why](../PROJECT_ARCHITECTURE.md#known-limits)).
- In Chrome, a phone held sideways had trouble joining a call; not solved.
- Three known faults in Prisma's command-line tool, which isn't exposed to visitors.
- Deleting a person deletes the meetings they organized.
- No certification (SOC 2, ISO 27001, HIPAA) is held or claimed.
