# Phase 7 Architecture — Home & Today: The Intelligent Daily Command Center

## Purpose

Home answers seven questions the moment it opens: What matters today? What needs attention? What meetings do I have? What should I prepare? What commitments remain? What conversations need responses? What should I do next?

It does this as a **read-model over canonical records** — Home owns no data of its own. Every list, every mutation, and every AI answer routes through the module that owns the record.

## The six-module architecture is preserved

Primary navigation is unchanged: Home · Inbox · Calendar · Meetings · Intelligence · People (Settings separate). No new primary modules were added — Tasks, Priorities, Briefings, Notifications, Focus are Home experiences over existing data.

## 1. Aggregation layer (`src/lib/server/home/`)

Three server services, all permission-aware, all reading through existing module query helpers:

### `priorities.ts` — unified priority center
- **Sources**: `MeetingAction` (owned by me, in meetings I can access via `accessibleMeetingIds`; internal-visibility actions only for my meetings or member/host foreign access), `FollowUp` (my inbox follow-ups — confirmed, manual, and ai-suggested), `MeetingDecision` (status `pending-approval` in meetings I host).
- **Categories**: `overdue` (due before local today), `today`, `upcoming`, `waiting` (proposed / blocked / snoozed / ai-suggested — items needing a decision or unblock, not a clock), `completed` (done within 7 days).
- **Canonical identity**: every item carries `key = sourceType:sourceId` — the dedupe unit within and across widgets.
- Day boundaries are computed in the user's `SchedulingPreference.timeZone` (`localDayBounds`), so DST and cross-timezone events categorize correctly.

### `attention.ts` — ranked attention queue
- **Sources**: pending-approval decisions (my meetings), pending calendar invitations, unread priority conversations (weight ≥ `PRIORITY_THRESHOLD`), unaccepted assignments, deadline escalations (overdue / due-today from the priority list), recent unread notifications.
- **Ranking is deterministic**: kind weight (approval 80 → notification 20) + priority bonus + overdue severity (+10/day, capped) + due-today bonus. No AI scoring, no invented urgency. Items dedupe by canonical key; the same record shown in Priorities and Attention links to the same source.

### `today.ts` — the snapshot assembler
One `getTodaySnapshot(user)` call parallelizes: priorities, inbox counts, calendar occurrences (tz-correct today window), conflicts, pending invitations, notifications, org membership — then one more round for next-meeting detail (participants, agenda/documents/action counts, outstanding actions) and attention. Side effect: `deliverDueReminders` runs first (due calendar reminders become notifications on authenticated activity).

**Next Meeting** = nearest not-ended occurrence, preferring meeting-linked events; falls back honestly to the next calendar event (no join link invented). **My Day** = today's timeline with live/past state, prep badges (agenda items + open actions per meeting), factual free windows (gaps ≥30 min between timed events, clamped to 07:00–21:00 local), conflicts, invitations, and what's coming up.

**Performance**: 45–49 ms end-to-end for the full snapshot (measured, cold), ~12 Prisma queries in 2 parallel rounds. No N+1 (group-bys for per-meeting counts).

## 2. API surface

| Route | Purpose |
| --- | --- |
| `GET /api/home/today` | Full snapshot for background refresh (page server-renders the same service) |
| `PATCH /api/home/priorities/[key]` | Canonical mutations, dispatched by source type |
| `GET/PATCH /api/notifications` | Notification list + read state (ids or mark-all) |

`PATCH /api/home/priorities/[key]` never writes directly — it routes to canonical writers:
- **meeting-action** → `resolveWorkspaceAccess` (session viewer, real permission check) → `applyWorkspaceOp` (`action.event` accept/complete/reopen, `action.update` dueAt) — audit trail and live-room broadcast come free from the op engine.
- **follow-up** → `updateFollowUp` / `confirmFollowUp` (ownership re-checked inside).
- **approval** → `decision.approve` op via workspace permissions.
Rate-limited (30/min/user). Zod-validated. Home keeps no separate task store.

## 3. UI (`src/components/home/`)

- `home-view.tsx` — orchestrator: greeting (SSR-safe clock), section ordering/visibility from preferences, refresh after mutations + window-refocus (≥60 s), `/` shortcut, default-view focus.
- `briefing-card.tsx` — deterministic linked facts always visible; AI paragraph on demand via Phase 6 `/api/ai/briefing`, cached in localStorage keyed by a facts-hash (30 min TTL, invalidates when the day changes).
- `next-meeting-card.tsx` — flagship card: countdown/live badge, participants, prep chips, outstanding actions, Prepare-with-AI (Phase 3 `/api/calendar/prep`, grounded), pre-join/workspace links.
- `my-day-timeline.tsx` — time rail with live dots, now marker (client clock in the user's tz), free windows, conflicts, invitations.
- `priorities-panel.tsx` — category tabs with counts, optimistic mutations with rollback, reschedule (datetime input), confirm/dismiss for AI-suggested follow-ups, approve/reject for decisions, focus hand-off.
- `attention-panel.tsx` — ranked queue with contextual action labels.
- `quick-actions.tsx` — Start/Join, Schedule, Compose, Follow-up (canonical inbox server action), Ask MeetingOS.
- `ai-command-bar.tsx` — dialog reusing Phase 6 `CopilotChat` (streaming, citations, safe-action proposals) with Home context and suggested prompts.
- `focus-view.tsx` — one item, ring timer (15/25/45), pause/resume, complete via canonical PATCH, Esc exits. No scores, no streaks, no monitoring.
- `home-customize.tsx` — section order/visibility, default priority tab, default view.

Personalization is device-level (localStorage via the existing preferences provider) — instant, private, no setup. Timezone lives in Scheduling settings; briefing style in AI preferences; notification preferences in Settings → Notifications. All defaults work out of the box.

`CopilotChat` gained optional `pendingQuestion` / `suggestions` props (backward compatible) to support the command bar.

## 4. Notifications

The existing `Notification` model and `deliverDueReminders` engine are the only writers (calendar reminders; the bell and Home read state). No second notification engine. **Phase 7 fixed a latent Phase 3 bug**: `Intl.DateTimeFormat` on this runtime rejects `timeZoneName` combined with `dateStyle/timeStyle` — reminder delivery had been silently crashing (swallowed by catch handlers) until Phase 7 exercised it. Reminders now deliver, series re-arm, and quiet hours hold.

The bell (`src/components/app/notifications.tsx`) is now live: unread badge, deep links, per-item and mark-all read, reloads on navigation.

## 5. Security model

- Every endpoint re-authenticates (`getSessionUser`); 401 unauthenticated.
- Aggregation is user-scoped end to end: priorities/attention/notification queries filter by `userId`/`ownerId`/email; meeting access via `accessibleMeetingIds` (own + foreign with role), internal-visibility actions only where the workspace permission model allows.
- Mutations re-resolve workspace permissions server-side — client flags (`canComplete`, `canReschedule`) are UI hints only.
- Verified by `scripts/p7-security.ts` (18 checks): unauthenticated 401s; demo↔Alex isolation in both directions; cross-user complete/snooze/approve blocked (403/404); cross-user notification writes blocked; private strategy meeting absent from demo's snapshot; data unchanged after attack attempts.

## 6. Demo data (Phase 7 fixtures in `scripts/reseed-demo.ts`)

Idempotent `ensurePhase7Fixtures` (runs on every reseed, both fresh and existing paths): moves the migration-checkpoint meeting + linked calendar event to later today with invited Northwind participants; adds a prep block with a due reminder (delivers on first Home load); a decision pending approval; commitments in every priority state (overdue / due-today accepted / blocked / proposed / uncompleted); two notifications; a pending invitation from Alex. Demo Mode is labeled (Dev badge on dev fixtures, "Development mailbox" note).

## 7. In Numbers

- 3 server services, 3 API routes, 10 UI components, 1 preferences extension, 1 bell activation
- Snapshot: ~45 ms, 2 query rounds
- Security: 18/18 checks pass
- lint clean on all Phase 7 files; `tsc --noEmit` clean; production build passes
- Pre-existing Phase 4/5 lint warnings (23) are unchanged and out of scope

## 8. Known limitations

- The AI briefing paragraph is cached client-side per device (30 min / facts-hash); two devices may briefly differ.
- Free windows show factual gaps between scheduled events (07:00–21:00 local) — they are not scheduling suggestions and ignore working-hour preferences.
- Focus sessions are local to the tab session; there is no session history (by design — no productivity tracking).
- The notification count in the bell polls on navigation/focus rather than pushing (no push infrastructure is configured; nothing pretends otherwise).
