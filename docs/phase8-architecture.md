# PHASE 8 ARCHITECTURE — PEOPLE & RELATIONSHIPS
## MeetingOS — The Connected Professional Network

Phase 8 builds the sixth primary module around one principle: **a person is a relationship, not a row**. Every screen answers "who is this person to me, and what's open between us" from records the user is already authorized to see — never from a parallel copy.

---

## 1. Position in the system

```
┌────────────────────────────────────────────────────────────────────┐
│                        MeetingOS six modules                       │
│   Home · Inbox · Calendar · Meetings · Intelligence · ★ PEOPLE ★   │
└────────────────────────────────────────────────────────────────────┘
                                     │ reads (never duplicates)
        ┌────────────────────────────┼──────────────────────────┐
        ▼                            ▼                          ▼
   Inbox threads              Calendar events            Meeting records
   (participants)             (participants)             (Passport: decisions,
        ▲                            ▲                    actions, documents,
        │                            │                     notes, invitations)
        └──────────────┬─────────────┘                          │
                       ▼                                          ▼
              ┌────────────────────┐                    ┌────────────────┐
              │ Contact (canonical)│◀──── identity ────▶│ Phase 6 memory │
              │  + identity ledger │      ledger sync    │ (AI retrieval) │
              └────────────────────┘                    └────────────────┘
```

**What People adds**: the identity ledger, professional organizations, notes/tags, the relationship timeline view, commitment views, duplicate resolution, import/export, and the AI dossier. **What it never adds**: a second copy of messages, events, meetings, decisions, actions, tasks or notifications.

---

## 2. Data model (migration `phase8_people_relationships`)

| Entity | Role | Key constraints |
|---|---|---|
| `Contact` *(extended)* | canonical person record | `@@unique([userId, emailAddress])` stays; + `archivedAt`, `mergedIntoId`, `source`, `avatarToken`, `phone`, `location` |
| `ContactIdentity` | the identity ledger — every email/phone/provider-id a person was seen with, source-labeled | `@@unique([userId, kind, value])` — **one identity → one contact per user, enforced by the database** |
| `ContactOrganization` | professional entity (client/partner/vendor) | `@@unique([userId, nameKey])`; **separate from the internal tenant `Organization`** — no mapping exists |
| `ContactAffiliation` | person ↔ org role | current (`endDate` null) / former / `isPrimary`; `@@unique([contactId, organizationId])` |
| `ContactTag` + `ContactTagAssignment` | user-defined relationship labels | `@@unique([userId, labelKey])`; never auto-assigned |
| `ContactNote` + `ContactNoteVersion` | explicit notes, private/shared, pinned | every edit preserves the prior body |
| `ContactMergeRecord` | merge audit + recovery | full pre-merge snapshot JSON, `reversedAt` |
| `FollowUp` *(extended)* | + `contactId`, + `reminderNotifiedAt` | the same canonical record Home aggregates |

**Deliberate omission**: no `RelationshipEventReference` table. The timeline is computed live (§4), so deleted sources disappear and revoked access retracts automatically — a denormalized event table would violate the Phase 8 data-integrity requirement.

**Identity distinction** (Part 16): authenticated `User`, external `Contact`, meeting `MeetingParticipant`/guest, tenant `Membership`, and `ContactIdentity` are separate concepts. They are related only through exact email matches at read time — never merged structurally.

---

## 3. Identity resolution (Part 7)

```
inbox participants ─┐
calendar attendees ─┼─▶ syncContactIdentities (throttled 60s/user, People loads)
meeting invitations ─┘          │ exact email match only
                                ▼
                    ContactIdentity upsert (source-labeled)
                                │
        suggestion layer (never automatic): normalized-name pairs
                                ▼
        Duplicates view → human compare → confirm → executeMerge (txn)
                                │ snapshot
                                ▼
        ContactMergeRecord → revertMerge (best-effort restore)
```

- Exact-match identity is the ONLY automatic linking (inherited from Phase 2's contract; names are never overwritten).
- Duplicate **suggestions** normalize names (strip trailing "(Company)" suffixes) — they require explicit human confirmation with a field-by-field preview.
- Merges are transactional: identities/affiliations/tags/notes/event-participant links/follow-ups move to the survivor; the merged row is archived (`mergedIntoId`), not deleted; the snapshot enables reversal.
- Multi-identity people (work + personal email) are first-class: **every reader matches the full identity set** — `contactEmailSet` is the single helper for timeline, commitments, briefings and conversations.

---

## 4. Relationship timeline (Part 5)

`getRelationshipTimeline(user, contactId, {types, from, to, before, limit})` — one live pass over:

| Type | Source | Authorization |
|---|---|---|
| email | `Conversation` (messages ∩ identity set) | own connected accounts |
| event | own `CalendarEvent` participants | ownership |
| meeting | `MeetingRecord` (calendar participants / invitations / room member emails) | `accessibleMeetingIds` ladder (own + admitted + invited) |
| decision / action / document | children of those meetings | same ladder, plus internal-visibility rules inherited from source reads |
| note / follow-up | `ContactNote`, `FollowUp` | userId ownership |

Events merge in memory, sort descending, group by month, paginate by date cursor. Each carries a deep link into the source module. **The security invariant** (verified by `p8-security.ts`): every `/meetings/<id>` href on any contact's timeline is inside the requesting user's accessible set — a contact profile never widens meeting access.

---

## 5. Commitments (Part 10)

Derived, not stored: "I owe them" = meeting actions owned by the user in meetings the contact attended + the user's open `FollowUp`s about them; "they owe me" = actions whose `ownerName`/identity emails match the contact in accessible meetings; "waiting" = blocked actions + snoozed follow-ups; overdue/upcoming/completed are status overlays. Mutations write through canonical records (`complete-follow-up` updates `FollowUp.status`); Home My Priorities sees the same rows.

---

## 6. Organizations (Part 6)

`ContactOrganization` is a professional entity — deliberately not a tenant. Directory + profile (people with current/former/primary affiliations, upcoming meetings, recent decisions/actions, open commitments) aggregate over member identities with the same permission surfaces (own events, own meetings). No email-domain inference, no automatic tenant mapping.

---

## 7. AI integration (Part 11)

```
Copilot (people context) ──▶ authorizedContactContext(user, contactId)
        │  ownership check          │ builds factual dossier:
        ▼                           │ identities, affiliations, next event,
   contextLabel =                   │ follow-ups, recent authorized emails
   "the relationship with X"        ▼
                        injected as citable source S1 into the RAG pipeline
```

The dossier is subject to the existing evidence contract: numbered citations, no invention, authority order, missing-info honesty. The system prompt gains **rule 8 (relationship boundaries)**: no inferred personality traits, emotions, intentions or predictions — factual assessments only. `generateRelationshipBriefing` matches the full identity set. Private notes about a person stay with the owner; the model never sees another user's records because ownership is re-checked per request.

---

## 8. Cross-module quick actions (Part 4)

| Action | Path | Implementation |
|---|---|---|
| Send message | `/inbox?compose=1&to=<email>` | existing `ComposeDialog` opens prefilled (additive param, consumed on open) |
| Schedule meeting | `/calendar?new=1&with=<email>&title=…` | existing event editor opens with the contact invited (additive param) |
| Start meeting | `/meetings` | existing instant-meeting hub |
| View conversation | profile Conversations tab → `/inbox?c=<id>` | real threads, no reader copy |
| Add follow-up | profile dialog | canonical `FollowUp` (+ contactId) |
| Edit contact | `ContactFormDialog` | PATCH + ops |

Both deep links are one-shot (params consumed via `history.replaceState`), so refreshes never re-trigger dialogs.

---

## 9. Import / export (Part 14)

Two-phase import: `plan` (parse → validate → duplicate-detect; writes nothing) then `commit` with an explicit mode — `new-only` (default; existing contacts untouched) or `new-and-update` (fills blanks, never replaces with empty). CSV parsing is server-side (RFC-4180-ish, quoted fields), capped at 2 MB / 500 rows. Export is the user's own contact fields only — note bodies and message content are structurally excluded. Both are audited.

---

## 10. Notifications (Part 15)

No second engine: `deliverDueContactFollowUpNotifications` (People loads) inserts into the existing `Notification` table, deduped per follow-up by `reminderNotifiedAt` and per title against the last 24h, with deep links to `?tab=commitments`. The Phase 7 bell renders them; read/unread, snooze and preferences remain the notification system's own.

---

## 11. Security model (Part 17)

- **Ownership scoping**: every table in §2 is userId-first; every query filters by it (the schema-wide convention since Phase 2).
- **The critical rule** — "seeing a contact profile grants nothing": all connected content (threads, events, meetings, decisions, documents) is re-authorized through its own module's rules at read time (§4 invariant test).
- **Merge safety**: cross-user merge attempts 404 before any transaction.
- **Audit**: mutation coverage per §12 of the delivery report; metadata carries ids, never content.
- Verified by `scripts/p8-security.ts` — 19/19.

---

## 12. Performance model (Part 19)

- Directory search: indexed columns + `OR` over name/email/org/title/identity values/tag keys; server-side with debounce (250 ms client) — ~12 ms.
- Card enrichment (next meeting): one batched query per page, never per card.
- Profile: five parallel aggregate passes; ~270 ms all-in.
- Timeline: per-source capped queries (`take ≤ 120`), in-memory merge, 30/page cursor pagination — ~23 ms.
- Identity sync: throttled to once per minute per user; bounded scans (≤ 2500 participants per source).
- No conversation-history scans for directory rendering; fuller content loads only inside the profile/timeline views.

---

## 13. Demo material (isolated to the demo user)

11 live contacts (starred Sarah Chen with private note + former Northwind affiliation; David Okafor with a personal-email second identity; a duplicate Sarah pair left unmerged for the walkthrough), 8 organizations, 6 tags, 2 contact-linked follow-ups, 5 archived automated senders — all owned by `demo@meetingos.dev`, invisible to any other identity (verified).

---

## 14. File map

```
prisma/migrations/…_phase8_people_relationships/
src/lib/server/people/        model · identities · directory · profile · timeline
                              commitments · organizations · duplicates
                              import-export · followups
src/app/(app)/people/         page · [contactId] · org/[orgId] · import
src/app/api/people/           route · [id] · [id]/ops · [id]/timeline
                              organizations(/ [id]) · merge · import · export · tags
src/components/people/        people-module · directory · overview · profile(+6 tabs)
                              duplicates-view · organizations · followups · import
                              contact-form-dialog · shared
src/lib/server/ai/            rag.ts (dossier) · module-intel.ts (identity-set brief)
                              prompts.ts (rule 8)
scripts/                      p8-smoke · p8-security · p8-capture · p8-verify-seed
                              reseed-demo.ts (ensurePhase8Fixtures)
```
