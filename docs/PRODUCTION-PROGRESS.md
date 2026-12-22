# MeetingOS — Production Engineering Progress Log

Living checkpoint log. Each session continues from the last verified checkpoint
here instead of re-auditing. Secrets never appear in this file.

Baseline audit (before this work): [AUDIT-2026-12-22.md](AUDIT-2026-12-22.md).

---

## Checkpoint 1 — 2026-12-22: Supabase foundation (Postgres, Auth, RLS)

### What the Supabase project contained before any change

Inspected read-only over the session pooler (Postgres 17.12, eu-west-1):

| Item | State |
|---|---|
| Tables in `public` | none |
| `auth.users` | 0 |
| Storage buckets | none |
| RLS policies | none |
| Realtime publications | none |
| Extensions | pgcrypto, uuid-ossp, pg_stat_statements, supabase_vault |
| Auth settings | email provider on, sign-up open, **email confirmation required** (`mailer_autoconfirm=false`), no OAuth providers |

The project was empty, so no backup or data migration was needed and no
destructive operation was performed. The local SQLite data (demo and test
fixtures only) was intentionally **not** migrated: production starts clean.

### Decisions

| Decision | Choice | Why |
|---|---|---|
| ORM | Keep Prisma, point it at Supabase Postgres | ~80 models and all server logic (authorization, validation, tests) are Prisma; rewriting to supabase-js would be a rewrite with no product gain. |
| Data access path | Server only (Next.js → Prisma as table owner) | Authorization logic already lives server-side and is tested. The browser never queries tables directly. |
| RLS | Enabled on **every** table; API-role privileges revoked; default privileges revoked for future tables; owner-only `SELECT` policies on `User` and `Notification` | Supabase exposes `public` through the Data API with the public key. Without this, every row would be readable by anyone. RLS is defence-in-depth behind the server checks, and the narrow policies are what a browser Realtime channel will use. |
| Auth | Supabase Auth, cookies **HttpOnly**, all auth calls through `/api/auth/*` | Real verification, recovery and session refresh; keeps the existing "browser never sees tokens" property. |
| Identity | `User.id` = `auth.users.id`; profile + personal workspace provisioned on first verified session | One canonical identity; no password hashes or session table in the app schema. |
| Session verification | `getClaims()` (JWT verified via JWKS) **plus** a check that the `auth.sessions` row still exists | Local JWT verification alone keeps a token valid ~1h after sign-out/reset; the session check makes revocation immediate. Runs in parallel with the profile lookup. |
| Route guard | `src/proxy.ts` (Next 16 proxy): refreshes cookies, redirects signed-out page visits; guests may still open `/meetings/join/*` | Fixes audit defect C3 (app shell rendered to signed-out visitors). APIs still authorize themselves. |
| Account deletion | `auth.users` delete trigger removes the profile; owned records cascade | Verified on real data (users with contacts and meetings). |
| Tests | Throwaway Postgres schema per run (`test_<random>`), dropped at the end | Tests never touch `public`. A separate Supabase dev project is still recommended. |

### Migrations (prisma/migrations)

| Migration | Content | Destructive? |
|---|---|---|
| `20261222000000_postgres_baseline` | 83 tables, indexes, FKs generated from `schema.prisma` | No |
| `20261222000100_rls_lockdown` | RLS on all tables, revokes, two owner-only policies | No |
| `20261222000200_auth_user_lifecycle` | `on_auth_user_deleted` trigger | No |

SQLite history is archived in `prisma/archive/sqlite-migrations/`.

### Defects found and fixed in this checkpoint

| Defect | Severity | Fix |
|---|---|---|
| Concurrent bookings could double-book a slot (hidden by SQLite's single writer) | High | `pg_advisory_xact_lock` per organizer in book and reschedule transactions; race test passes. |
| Home crashed for new users ("Could not allocate a booking slug") when two first requests raced | High | Slug allocation treats a `userId` conflict as already created; only slug collisions retry; other errors rethrow. |
| Same check-then-create race in meeting room / workspace / canvas scaffolding | Medium | Atomic upserts (canvas tolerates P2002). |
| Account menu "Sign out" only navigated to /sign-in; the session stayed alive | High | Calls `POST /api/auth/sign-out`, then navigates. |
| Sidebar showed placeholder "You / Personal workspace" | Low | Server-resolved account passed to the shell. |
| Search was case-sensitive on Postgres (SQLite LIKE was not) | Medium | `mode: "insensitive"` on all `contains` filters. |
| Forgot-password showed nothing on success | Low | Non-enumerating "if an account exists…" confirmation. |
| Sign-up logged users in without verifying email (audit C4) | Medium | Confirmation required; unconfirmed sign-in returns `email-not-confirmed` with resend. |
| Demo Mode enabled against the real project | Medium | `DEMO_MODE_ENABLED=false`; demo now uses Supabase admin magic-link (no password) when enabled on non-production deployments. |
| `.env` with secrets not git-ignored (audit C5) | High | `.env`, `.env.*`, DB files, storage ignored; `.env.example` added. Repository initialised with history. |
| Critical `cross-spawn`, high `dompurify` advisories | High | `npm audit fix` (non-breaking). |

### Verification evidence

**End-to-end auth and isolation** — `node scripts/e2e/auth-isolation.mjs http://localhost:3001`
against the running app and the real Supabase project (two throwaway users created through the
admin API so no email is sent; deleted afterwards): **31/31 passed**.

Covered: confirmation link creates session; unconfirmed account cannot sign in; confirmation link
is single-use; auth cookie is HttpOnly; password sign-in; wrong password rejected; user B cannot
read, delete or list user A's contact by ID; B is denied A's meeting workspace and passport; with
B's own JWT against the Data API, B sees exactly one `User` row (its own) and is refused the
`Contact` table; the anonymous key reads nothing; reset is refused without a recovery session and
for an ordinary session; the recovery link sets a new password; the old password stops working;
**B's other sessions are revoked immediately**; sign-out ends the session; signed-out page visits
redirect to sign-in. A follow-up check confirmed no orphaned rows remain.

**Browser (built-in browser, desktop width)**: signed-out `/home` → sign-in with `next`; real
sign-in → Home for a brand-new user with honest empty states; sidebar shows the account; menu
sign-out ends the session; `/people` then redirects to sign-in.

**Data API exposure**: with the publishable key, `User`, `Contact`, `Conversation`,
`MeetingRecord`, `Notification` and `_prisma_migrations` all return `42501 permission denied`.
Catalog check: 84/84 tables have RLS enabled; only `User` and `Notification` grant `SELECT` to
`authenticated`.

**Static checks**: `tsc --noEmit` clean. `next build` succeeds. ESLint: the 20 pre-existing
errors in the live room / workspace components remain (none introduced). `npm audit --omit=dev`:
0 critical, 13 high, all requiring major upgrades (Prisma 7; Excalidraw → mermaid → lodash-es).

**Unit tests**: see the latest run recorded at the end of this file.

### Known limitations and blockers (carried forward)

1. **Latency from this workstation.** ~260 ms per query to the eu-west-1 pooler; Home takes
   ~8 s, heavy pages longer, and DB-heavy unit tests need long timeouts. Host the app in the same
   region (e.g. Vercel `dub1`) — then it is ~1–2 ms per query. Not a code defect, but pages that
   issue many sequential queries should still be batched.
2. **Email delivery.** Supabase's built-in mailer is for testing (very low hourly limit, and by
   default it only delivers to project team members). Configure custom SMTP (e.g. Resend,
   Postmark) in Auth settings before real sign-ups.
3. **Auth dashboard settings to set** (not changeable from here without a management token):
   Site URL = production origin; Redirect URLs = `<origin>/auth/callback` for each environment;
   recommended: switch email templates to the `token_hash` form
   (`{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=…&next=…`) so links work when
   opened on a different device than the one that signed up (PKCE links only work in the same
   browser). `/auth/callback` already supports both.
4. **Credentials were shared in chat.** Rotate the database password and the secret key once the
   deployment's secret store is set up, and update `.env` / host secrets.
5. **Organization-level tenancy** (audit finding 3) is not yet implemented — every user is still
   a one-person workspace. Next major step; must be done before multi-member data exists.
6. **Single-process infrastructure** (audit finding 8): in-memory workspace realtime bus, in-memory
   rate limiting, local-disk files. Next steps: Supabase Realtime, Storage buckets, shared limiter.
7. **Integrations** remain as audited: Gmail/Outlook adapters missing; Google/Microsoft Calendar
   untested; AI provider not configured; LiveKit not configured.
8. **Lint errors** in the live room / workspace and the remaining high advisories (major upgrades).

### Next checkpoint (planned order)

1. Organization tenancy: `organizationId` on business tables, membership roles, invitations,
   org-scoped authorization helpers + tests (before any multi-member data exists).
2. Storage: private buckets (`meeting-documents`, `recordings`, `avatars`, `imports`) with
   storage RLS mirroring table access; move local-disk writes.
3. Realtime: replace the in-process SSE bus with Supabase Realtime (Broadcast for workspace ops,
   Presence for participants, postgres_changes for notifications) with server-minted short-lived
   tokens; evaluate Yjs for notes.
4. Settings / onboarding persistence to the database.
5. Integrations one at a time as credentials arrive (AI provider first).

### Unit test record (checkpoint 1)

`npx vitest run` against throwaway Postgres schemas on the Supabase project:
**10/10 files, 102/102 tests passed** (2026-12-22). Earlier runs in this checkpoint failed
on (a) the booking double-booking race — fixed with an advisory lock — and (b) session-pooler
connection exhaustion from parallel workers — fixed by capping each worker's pool at 3.

---

## Checkpoint 2 — 2026-12-22: Organization tenancy

Design and rationale: [TENANCY-ARCHITECTURE.md](TENANCY-ARCHITECTURE.md).

### Architecture implemented

- **Organization data vs personal data.** Meetings (and everything inside them), calendar events
  and bookings belong to an organization. Mailboxes, inbox, drafts, follow-ups, connected
  calendars, notifications, scheduling settings, AI preferences and the People directory stay
  personal to the user (contacts are derived from private mail; sharing them automatically would
  disclose an employee's correspondents).
- **Roles** owner / admin / member with a single permission matrix (`src/lib/server/tenant.ts`).
  Meeting-level roles (organizer, host, co-host, participant, guest) are unchanged and still
  allow invited external people and guests into meetings.
- **Meeting authority** (`meetingAuthority`): the organizer only while still a member of the
  meeting's organization; org owners/admins get host-level access. Applied to all 14 organizer
  checks (join, host controls, recordings, transcript, recording files, state, workspace, AI).
- **Active organization**: HttpOnly cookie, re-validated against `Membership` on every request
  (`getTenantContext`), fallback to the personal workspace. Decides where new meetings/events
  are created, the Meetings list, and the org shown in Settings. Calendar and Home show the
  user's time across all orgs they currently belong to.
- **Organization service** (`src/lib/server/orgs/service.ts`): create, rename, delete (owner,
  exact-name confirmation), members, role changes, remove/leave, invitations (create, list,
  revoke, preview, accept), audit log. Membership mutations hold a per-org advisory lock;
  every call re-checks membership and role in the database.
- **Removal revokes access** in the same transaction: participant seats and meeting invitations
  in that org's meetings are revoked; organizer access ends because it requires membership;
  the organization keeps the data.
- **HTTP API**: `/api/orgs`, `/api/orgs/active`, `/api/orgs/[id]`, `/api/orgs/[id]/members[/userId]`,
  `/api/orgs/[id]/invitations[/invitationId]`, `/api/orgs/[id]/audit`, `/api/invitations/accept`;
  page `/invite/[token]`. Non-members receive 404 (no existence leak).
- **UI wired to real data (no redesign)**: workspace switcher lists real memberships and switches
  server-side; Settings → Members (roster, roles, remove/leave, invite with one-time link,
  revoke); Settings → Organization (rename, create, delete). "Organization type" stays a
  device-local display preference and is labelled as such.

### Database changes

| Migration | Content |
|---|---|
| `20261222010000_org_tenancy` | `Organization.personal`, `.createdById`; `AuditEvent.organizationId`; `MeetingRecord.organizationId` (backfilled, NOT NULL); FKs `MeetingRecord`/`CalendarEvent`/`Booking` → `Organization` (cascade); `OrganizationInvitation` table (RLS on, no API grants); role CHECK constraints; indexes on tenant FKs; repair of calendar `orgId` values that pointed at no organization |
| `20261222010100_tenant_guards_rls` | `app` schema helpers (`is_org_member`, `has_org_role`, `is_meeting_participant`, `assert_org_member`); tenant-guard triggers on `MeetingRecord`, `CalendarEvent`, `Booking`; personal-workspace single-member trigger; RLS policies + SELECT-only grants on `Organization`, `Membership`, `OrganizationInvitation` (no `tokenHash`), `MeetingRecord` (no `prepNotes`), `CalendarEvent`; account deletion also removes the user's personal workspaces |

Both are additive. Rollback script (not run; needs approval because it drops the invitation
table): `prisma/rollback/checkpoint2_down.sql`.

**Backup before migrating**: `node scripts/db/backup.mjs` → `backups/2026-12-22T01-10-47-580Z/`
(84 tables; non-empty: AuditEvent 36, Organization 7, _prisma_migrations 3; 0 auth users).
The 7 organizations were empty personal workspaces left by my checkpoint-1 test accounts (the
lifecycle gap fixed in this checkpoint) and were deleted after the backup.

### RLS / permission model (direct database access with a user's JWT)

| Table | Readable by | Columns withheld | Writes |
|---|---|---|---|
| Organization | members | – | none |
| Membership | members of the same org | – | none |
| OrganizationInvitation | org owners/admins | `tokenHash` | none |
| MeetingRecord | organizer while a member; org owners/admins; active participants | `prepNotes` | none |
| CalendarEvent | owner while a member of its org | – | none |
| User / Notification | self (checkpoint 1) | – | none |
| all other 78 tables | nobody (no grants) | – | none |

### Evidence

| Suite | Command | Result |
|---|---|---|
| Tenancy end-to-end (real Supabase, HTTP + Data API + triggers) | `node scripts/e2e/tenancy.mjs http://localhost:3001` | **61/61** |
| Auth regression (checkpoint 1) | `node scripts/e2e/auth-isolation.mjs http://localhost:3001` | **31/31** |
| Tenancy service integration (Postgres) | `npx vitest run tests/unit/tenancy.test.ts` | **16/16** |
| Full unit suite | `npx vitest run` | **11/11 files, 118/118 tests** (102 existing + 16 tenancy) |
| Typecheck / build | `tsc --noEmit`, `next build` | clean / succeeds |
| Lint | `eslint .` | 20 pre-existing errors (live room/workspace); 0 in new code |

The tenancy e2e covers: two orgs; owner/admin/member and an outsider; invitations (wrong account
403, single use 410, expiry 410, forged token 404); member cannot invite or self-promote; admin
cannot invite an owner or demote the owner; last owner cannot leave; audit log restricted to
admins; every cross-org mutation (rename, delete, remove member, list) → 404; switching into a
foreign org refused; forged active-org cookie ignored; new meetings land in the active org;
cross-org workspace/passport access denied; RLS reads scoped as in the table above, withheld
columns unreadable, all direct writes refused and verified unchanged; triggers reject a meeting
in a foreign org, moving a meeting across orgs, joining someone's personal workspace, and
unknown roles; demotion removes rights immediately; removal revokes workspace access, the
membership, switching back and RLS visibility at once while the org keeps the data; leaving;
full cleanup with nothing left behind.

**Browser** (built-in browser): sign-in with `next` returns to Settings → Organization; creating
an organization makes it active in the switcher; the switcher lists Personal + the new org;
Members shows the real roster; invite produces a one-time link; the invite page refuses a
signed-in account whose email doesn't match. (The two settings components were refactored
afterwards for lint rules only — same requests, verified by typecheck/lint, not re-clicked.)

### Security issues found and fixed during this checkpoint

1. A revoked meeting participant (`removedAt` set) still counted as "existing participant" at
   join time and skipped the passcode and waiting room. Fixed.
2. Organizer rights were "owns the record" with no tenant check — a departed member kept full
   control of the organization's meetings. Fixed via `meetingAuthority`.
3. Calendar sync could write `orgId = "unknown"`. Fixed (personal workspace) and backed by a FK.
4. Deleting an account left its personal workspace behind. Fixed in the lifecycle trigger.
5. Caught before running: a Prisma diff against the production URL as "shadow database" would
   have reset production. The migration was generated offline from the previous schema file
   instead; never point a shadow database at a live project.

### Remaining limitations

- People directory is personal per user; a shared org directory needs an explicit "share" model.
- If an account is deleted while it is the **sole owner** of a shared organization, that
  organization is left without members. No account-deletion UI exists yet; when it is built it
  must require transferring ownership first.
- Meetings organized by a deleted account are deleted with it (`MeetingRecord.userId` cascades).
  Org-owned meetings should survive; requires an ownership-transfer step or nullable organizer.
- Org admins get host-level access to org meetings in the product; AI/memory features stay at
  organizer/participant level (more conservative).
- Invitations are delivered by copying a link (no email provider yet).
- No "projects" model exists; none was invented.
- Bookings from public pages go to the organizer's personal workspace.
