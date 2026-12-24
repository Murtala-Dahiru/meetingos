# MeetingOS — Organization Tenancy Architecture (Checkpoint 2)

Status: implemented in checkpoint 2. The checks are in [TESTING.md](../TESTING.md).

## 1. What exists before this checkpoint

- `Organization` (id, name) and `Membership` (userId, organizationId, role owner|admin|member)
  exist. Every user gets one "Personal Workspace" org at provisioning. Nothing reads them except
  `getOrgId()` = "the user's first membership", used to stamp `CalendarEvent.orgId` and
  `Booking.orgId` (plain strings, no foreign key; calendar sync wrote `"unknown"` when absent).
- Every business record is owned by a **user** (`userId` / `ownerUserId` / `organizerUserId`).
  Authorization is per user, in server code.
- Meetings are deliberately cross-boundary: an organizer invites people by email; participants
  can be other users or signed-out guests (`MeetingParticipant`, `MeetingInvitation`,
  `MeetingAdmission`). This is a core product capability and must keep working.
- RLS is enabled on all 84 tables with API-role privileges revoked; only `User` and
  `Notification` are readable (own rows) by `authenticated`.

## 2. Ownership model — the central decision

A professional uses MeetingOS in several organizations (their own company, a client's workspace,
a personal workspace). Two kinds of data exist, and conflating them would either leak private
data to employers/colleagues or leave company data with people who have left.

| Class | Belongs to | Visible to | Examples |
|---|---|---|---|
| **Organization data** | an `Organization` (tenant) | members, per role and per-record rules | meetings and everything inside them (agenda, notes, canvas, documents, decisions, actions, polls, recordings, transcripts, chat), calendar events created in MeetingOS, bookings |
| **Personal data** | a `User` | only that user, in every org they switch to | connected mailboxes and all inbox data, drafts, follow-ups, connected calendars, notifications, scheduling preferences / booking page settings, AI preferences and usage, the People directory |

Why the People directory stays personal in this checkpoint: contacts are auto-created from the
user's **private mailbox**. Making them org-shared would disclose who an employee corresponds with
to every colleague. A shared organization directory is a legitimate future feature, but it needs an
explicit "share to organization" action, not an automatic one. (Recorded as a limitation.)

There is no "projects" model in the codebase; none is invented here.

### Tenant-owned root tables

| Table | Tenant column | Owner column | Notes |
|---|---|---|---|
| `MeetingRecord` | `organizationId` (new, NOT NULL, FK) | `userId` (organizer) | the Meeting Passport; ~30 child tables inherit through it |
| `CalendarEvent` | `orgId` (existing; FK added) | `ownerUserId` | events synced from a personal provider calendar go to the owner's personal org |
| `Booking` | `orgId` (existing; FK added) | `organizerUserId` | public booking pages are personal → personal org |
| `OrganizationInvitation` | `organizationId` (new table) | `invitedById` | |
| `AuditEvent` | `organizationId` (new, nullable) | `userId` | org admin audit trail |

Child tables are reached only through their root (every server path loads the root and authorizes
it first), so they need no tenant column.

## 3. Roles and permissions

Organization roles (`Membership.role`): **owner**, **admin**, **member**. Meeting-level roles
(organizer, host, co-host, participant, guest) are unchanged and apply inside a meeting.

| Action | owner | admin | member |
|---|---|---|---|
| See org, member list | ✓ | ✓ | ✓ |
| Rename org | ✓ | ✓ | – |
| Invite (as member/admin) | ✓ | ✓ | – |
| Invite as owner | ✓ | – | – |
| Revoke invitation | ✓ | ✓ | – |
| Change roles of members/admins | ✓ | ✓ (never to/from owner) | – |
| Change an owner's role / make owner | ✓ | – | – |
| Remove member | ✓ (anyone but the last owner) | ✓ (members only) | – |
| Leave org | ✓ unless last owner | ✓ | ✓ |
| Delete org | ✓ (not a personal workspace) | – | – |
| View org audit log | ✓ | ✓ | – |
| Access an org meeting they are not part of | host-level access | host-level access | – |

Invariants: an org always has ≥1 owner; nobody can raise their own role; personal workspaces have
exactly one member and cannot be shared, left or deleted.

### Meeting access with tenancy

Organizer access requires that the organizer **is still a member** of the meeting's organization.
Org owners/admins get host-level access to their org's meetings. Invited participants and guests
keep working across organizations (that is the product). When a member is removed from an org,
their participant rows and pending meeting invitations in that org's meetings are revoked in the
same transaction, so a departed member loses all access to the org's meetings.

## 4. Active organization ("switching")

- The active org is held in an HttpOnly cookie `mo_active_org`. It is a **preference, never an
  authority**: every request re-validates it against `Membership`; an invalid or stale value
  falls back to the personal workspace.
- Switching is `POST /api/orgs/active`, which checks membership before setting the cookie.
- The active org decides: where new meetings/events are created, which org's settings, members,
  invitations and audit log are shown, and the Meetings list. Calendar and Home show the user's
  time across **all orgs they are currently a member of** (a person has one calendar).
- Browser-supplied organization IDs are never trusted: every org-scoped API resolves the org from
  the URL/body **and** verifies membership + role server-side.

## 5. Invitations

`OrganizationInvitation`: email, role, `tokenHash` (SHA-256 of a 32-byte random token; the raw
token is shown once), `expiresAt` (7 days), `acceptedAt/acceptedById`, `revokedAt`.

Acceptance (`POST /api/invitations/accept`): signed-in user, email must equal the invited email
(case-insensitive) and be Supabase-verified; token not expired/revoked/accepted. Single use is
enforced atomically (`UPDATE … WHERE acceptedAt IS NULL AND revokedAt IS NULL AND expiresAt > now()`
inside the transaction that creates the membership). Email delivery is not configured, so the API
returns the link for the admin to share; nothing claims an email was sent.

## 6. Database enforcement (independent of application code)

1. **Foreign keys**: `MeetingRecord.organizationId`, `CalendarEvent.orgId`, `Booking.orgId` →
   `Organization` (cascade on org deletion).
2. **Tenant guard triggers** (`BEFORE INSERT OR UPDATE OF` tenant/owner columns): the owner of a
   tenant row must be a member of its organization; a meeting linked to a calendar event must be in
   the event's org; a booking's event must be in the booking's org. A buggy or compromised server
   path cannot write cross-tenant rows.
3. **RLS for direct database access** (Data API with a user's JWT), via `SECURITY DEFINER` helpers
   in a non-exposed `app` schema:
   - `Organization`, `Membership`: readable by members of that org.
   - `OrganizationInvitation`: readable by org owners/admins, **without** the `tokenHash` column
     (column-level grant).
   - `MeetingRecord`: readable by its organizer while a member, org owners/admins, and active
     participants.
   - `CalendarEvent`: readable by its owner while a member of its org.
   - No INSERT/UPDATE/DELETE privileges for API roles on any table: all writes go through the
     server.
4. **Lifecycle**: deleting an auth user also deletes personal workspaces where they were the only
   member.

## 7. Migration plan

| Step | Migration | Destructive? |
|---|---|---|
| 1 | Backup: schema + row counts snapshot taken before applying | – |
| 2 | `20261222010000_org_tenancy`: add columns (nullable), backfill from the owner's personal org (else first membership), set NOT NULL, add FKs and indexes, create `OrganizationInvitation`, mark existing single-member "Personal Workspace" orgs as personal | No (additive; backfill only fills new columns) |
| 3 | `20261222010100_tenant_guards_rls`: `app` helper functions, triggers, policies, grants, lifecycle trigger update | No |

Rollback: both migrations are additive; the down path is dropping the added policies, triggers,
functions, table and columns (scripted in `prisma/rollback/` — never run without approval).
