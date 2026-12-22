# MeetingOS — Phase 2 Report: Universal Inbox 2.0

Status classification used throughout: **Implemented and verified** (works in the live preview,
covered by tests or browser verification) · **Implemented but not verified** (code exists, cannot
be tested in this environment) · **Blocked** (external dependency missing) · **Deferred**
(scheduled for a later phase, by design).

---

## 1. Implementation summary

Phase 2 turns the Universal Inbox from a module shell into a working communication system: a real
database foundation, real authentication, a provider-adapter sync engine, a fully interactive
premium three-pane workspace, deterministic explainable intelligence, grounded AI summaries and
reply drafting, follow-up tracking, authorized search, and typed contracts for the Phase 3
modules. Phase 1 code was preserved — the landing page, onboarding, module shells, design system,
and component library are untouched except where a seam (AuthGateway) was designed to be connected.

## 2. Completed features

- **Authentication (real)** — sign-up / sign-in / sign-out backed by SQLite sessions (HttpOnly
  cookies, scrypt password hashing, token-hash-at-rest). The Phase 1 auth screens are unchanged;
  only the `AuthGateway` implementation was swapped. Password reset and email verification are
  honestly blocked on an email delivery provider (see §4).
- **Universal Inbox UI** — Area B nav (10 views + connected accounts), Area C dense conversation
  list (unread, star, attachments, priority badges, follow-up state, provider chips), Area D reader
  (threaded messages, sanitized HTML with image consent, attachments, snooze/archive/delete with
  confirmation), Area E collapsible intelligence panel. Keyboard-first (j/k/e/s/u/r/f/c/? and /),
  multi-select with bulk actions, resizable panes, skeleton/empty/error states, offline banner,
  staleness banner, mobile list→detail navigation, tablet AI drawer.
- **Provider architecture** — `EmailProviderAdapter` contract (listThreads/send/removeThread/
  capabilities) with per-provider adapters behind one registry; availability is computed from
  credentials, never faked.
- **Development mailbox provider** — fully working local provider with clearly labeled sample
  data; exercises the real pipeline: initial sync, incremental sync, sends, deletes, simulate
  incoming. Verified three sync jobs (initial + two incremental, zero duplicates).
- **Sync engine** — idempotent upserts keyed on provider ids, revision cursors, SyncJob records
  with counts, retry with exponential backoff, provider-deletion handling, activity-triggered
  reconciliation (5 min window, full reconcile after 24 h).
- **Email operations** — read/unread, star, archive/restore, snooze, delete-everywhere, compose /
  reply / reply-all / forward, drafts, scheduled send (dispatched on inbox activity; a background
  worker in production), account switching, attachment download. Sending is idempotent per draft
  (unique send key) — verified by test: retry returns "already sent", exactly one message stored.
- **Priority intelligence** — deterministic, explainable, test-covered: direct questions, explicit
  deadlines, outstanding commitments, unanswered requests, awaiting-reply, starred contacts,
  attachment+ask. Urgent language alone never scores. User boost/mute overrides.
- **Follow-up intelligence** — rule-detected suggestions with stable dedupe keys (dismissed items
  never resurrect), confirm → commitment, complete with notes, snooze, manual reminders, linked
  source conversations.
- **AI layer** — grounded summaries (short/detailed/key-points/requests/questions/deadlines/
  next-steps), reply assistant (draft/follow-up/meeting-invite + transform modes), daily briefing.
  All grounded in a delimited digest of authorized content; prompt-injection defenses (untrusted
  data block, no tools, no invention); cached against conversation source version; daily budget
  (`INBOX_AI_DAILY_BUDGET`, default 200) with usage logging; time-boxed calls; honest extractive
  fallback labeled in the UI. Live-verified: real LLM summary and reply draft produced from actual
  thread content.
- **Search** — subject/sender/snippet + message-body matching (verified: "questionnaire" matched
  a body-only thread), snippets with match context, filters (account, unread, starred,
  attachments, contact, date range), counts, all inside the user's authorization scope.
- **Continuity** — contacts resolved by exact email (never speculative), related conversations
  with the same counterparty, follow-ups linked to sources, Home shows live unread/priority/
  follow-up counts, Settings → Integrations lists connected accounts with sync state.
- **Contracts (Part 11)** — typed Calendar (awaiting Phase 3, honestly labeled in the
  Schedule-a-meeting dialog), Home snapshot, People, Memory, and account-management contracts.

## 3. Working provider integrations

- **Development mailbox** — implemented and verified end-to-end in the live preview (connect,
  sync, read, star, archive, reply, AI, send, search, follow-ups, simulate incoming, mobile).

## 4. Provider-dependent blockers

- **Gmail / Microsoft Outlook** — **Blocked.** Requires verified OAuth client credentials
  (Google Cloud / Azure AD), approved redirect URIs on a public HTTPS origin, and for Gmail's
  restricted scopes, Google's verification process. None exist in this environment. The connect
  UI shows the exact requirement per provider and disables connecting rather than simulating it.
  The adapter contract and sync engine are provider-agnostic and ready for them.

## 5. Database migrations

`prisma/migrations/` — four migrations, applied to `db/custom.db` and verified deployable on a
fresh database:
1. `20261114200739_phase2_inbox_foundation` — all 19 entities (Part 7).
2. `…210000` — conversation folders + follow-up dedupe keys.
3. `…210001` — draft/follow-up → conversation relations.
4. `…210002` — nullable AISummary.conversationId (briefing cache).

## 6. API and service inventory

- Route handlers: `/api/auth/{sign-in,sign-up,sign-out,forgot-password,reset-password,
  resend-verification}`, `/api/inbox/ai/{summary,reply,briefing}`, `/api/inbox/attachments/[id]`.
- Server actions (`src/app/(app)/inbox/actions.ts`): account connect/disconnect/sync/simulate,
  triage (read/star/archive/snooze/delete/priority override), drafts (save/send/delete),
  follow-ups (confirm/create/update).
- Server libraries: `lib/server/inbox/{sync,accounts,queries,operations,priority,followups,
  contacts}` + `lib/server/inbox/ai/{engine,service}` + `lib/server/{db,crypto,session,audit,
  rate-limit,sanitize}`.

## 7. Security and permission model

Every query starts from the session userId (tested: user B sees none of user A's mailbox).
Sessions: HttpOnly cookie, SHA-256 token hash at rest. OAuth token vault: AES-256-GCM
(key from `APP_ENCRYPTION_KEY`). Email HTML: strict allowlist sanitization at ingest (scripts,
handlers, styles, forms, unsafe schemes removed; tested against XSS vectors), external images
blocked until user consent, inline `cid:` images served through the authorized attachment route.
Attachments: owner-scoped download, HTML-ish types neutralized, nosniff. Rate limits on auth and
AI routes. Privacy-aware audit trail (no bodies or credentials in logs). Untrusted email content
is delimited data for the AI — no tools, no instruction-following from message bodies.
No compliance certifications claimed.

## 8. Test results

- **TypeScript** `tsc --noEmit` — clean.
- **ESLint** — 0 errors.
- **Vitest** — 44/44 passed across 5 files: sanitizer (10), priority engine (9), follow-up
  detection (6), security primitives (12), inbox pipeline integration (7: initial sync, re-sync
  idempotency, cross-user isolation, attachment authz, idempotent send, follow-up dedupe,
  structure-based priority).
- **Browser E2E through the live preview** — sign-in → connect → read → star → AI summary →
  AI reply → send → search → follow-up confirm → simulate incoming → priority briefing → mobile
  reader. Zero console errors.
- **Production build** — `npm run build` succeeds (exit 0; clean route table: data-backed routes
  dynamic, marketing/module shells static). The production bundle was additionally booted with
  `next start` and verified end-to-end: sign-up and sign-in with real sessions, authenticated
  /inbox rendering the synced conversations, grounded LLM briefing via the API, and /home and
  /settings/integrations — all 200.

## 9. Visual previews

`download/inbox-01…12-*.png` — connect-first screen, connected list, reader, composer, AI reply
draft, sent thread, search, follow-ups, priority + briefing, simulated incoming, mobile reader, plus the post-recovery final verification.
The live app is on the preview (sign in → Inbox → Connect the development mailbox).

## 10. Known limitations

- Scheduled sends dispatch on inbox activity, not a cron worker (documented in the composer).
- Priority/search pass over the user's conversations in memory — fine at this scale; a large
  mailbox needs denormalized scores (schema supports it).
- In-process rate limiting (single instance); Redis-backed limiter for multi-instance deploys.
- The Gmail/Outlook adapters are intentionally absent until credentials exist (§4).
- `tsc` flagged a parsing quirk on one generic line late in hardening; fixed and re-verified clean.

### Operational note: sandbox runtime state

The sandbox platform can reset gitignored runtime state between sessions (`db/`, `.data/`, and
extra `.env` keys). Recovery is one command: `npx tsx scripts/reseed-demo.ts` — it restores the
env keys, re-applies all migrations, recreates the demo user (demo@meetingos.dev /
preview2026), and reconnects the development mailbox through the real sync pipeline. This
occurred once during Phase 2 hardening; the script was then verified against the actual wipe
(15 conversations re-synced, every flow re-verified on both the dev and production bundles).

## 11. Remaining work

1. Real-provider verification: provision OAuth clients + redirect origin, then implement the
   Gmail adapter against the existing contract (highest-value next step).
2. Deploy target selection (the production build itself is verified — §8).
3. Scheduled-send background worker; webhook receivers for Gmail/Graph history pushes.
4. Semantic search (needs a vector store — Part 5's "where infrastructure supports it").
5. Topbar notifications popover wired to the live Notification table (data already written).

## 12. Recommended next milestone

**Phase 3: Calendar & Scheduling** — the contract is in place (`lib/inbox/contracts.ts`), the
Schedule-a-meeting workflow is waiting for it, and it unlocks the Meetings module chain. In
parallel, provision the Gmail OAuth client to validate the adapter contract against a real
provider.
