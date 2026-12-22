# Phase 6 — AI Intelligence & Connected Professional Memory: Architecture

Verified facts this design is built on (M1 audit, all probed on this machine):

- Provider: `z-ai-web-dev-sdk`, server-side only. Model `glm-4-plus`.
  Non-streaming chat works; `stream: true` returns a `ReadableStream` of OpenAI-style
  SSE frames (`data: {"choices":[{"delta":{"content":"…"}}]}` … `data: [DONE]`).
  System role is honored. **There is no embeddings API** — semantic vectors are
  unavailable; retrieval is hybrid lexical + structured queries + LLM query
  understanding (no fabricated "vector search" claim).
- Auth: session cookie (`getSessionUser`); Demo Mode is a real isolated user;
  meeting guests are cookie-signed identities with no account. All first-class
  content is user-owned (`userId` columns) — tenant isolation = ownership scoping
  enforced on every query. Meeting workspaces add the `resolveWorkspaceAccess`
  ladder (organizer → admitted participant → invited member → guest), with
  `canSeeInternal` gating and private notes per owner.
- Existing AI infra reused: `AiUsageLog` (per-user daily budget),
  `MeetingArtifact` (typed AI outputs per room), post-meeting ASR transcription
  (`MeetingTranscript`, host-initiated, consent-based, no fabricated speakers),
  Inbox AI injection-defense pattern (delimited untrusted blocks).
- Six-module registry: `src/lib/config.ts`. The 5th module (`/memory`) is a
  placeholder today; Phase 6 renames it **Intelligence** (route `/memory` kept).

## Components (server, `src/lib/server/ai/`)

```
gateway.ts      single guarded path to the provider: runLlm (ported & generalized
                from inbox engine), streamLlm (SSE → async text deltas), budget
                check, timeout, availability probe
memory/sources.ts   canonical source extractors: one function per source type →
                { key, title, excerpt, searchText, meta, sourceUpdatedAt }
memory/indexer.ts   upsert/delete AiMemoryDoc rows (content-hash dedup, incremental
                by sourceUpdatedAt), permission-aware per-user enumeration of
                sources (own content + accessible meeting workspaces)
memory/jobs.ts   durable AiIndexJob queue (incremental/full/meeting), idempotent,
                retried ≤3, drained opportunistically + on demand
memory/retrieval.ts   hybrid search: user-scoped lexical scoring (BM25-lite) over
                AiMemoryDoc + structured DB queries for canonical facts; natural
                date parser; retrieval-time access re-check per hit
prompts.ts      system prompts: evidence rules, citation format [S1…], confirmed
                vs proposed vs unverified, refuse-when-missing, injection defense
rag.ts          question → context → (plan) → retrieve → grounded prompt → stream;
                returns sources for citation cards before first delta
actions.ts      safe-action registry: structured proposals only; server-side
                validation + permission re-check at execution; audit trail
activity.ts     AI activity log (feature, action, sources used)
```

## Data model (new)

- `AiConversation` / `AiMessage` — Copilot threads: role, content, citations,
  context snapshot (module + entity), engine used, feedback.
- `AiMemoryDoc` — the index. `ownerId` (whose memory), `sourceType`, `sourceId`,
  unique per (owner, source); title/excerpt/searchText/meta; `contentHash`
  (dedup → cheap incremental), `status`: ok | stale | failed | excluded
  (excluded = user opted this source out of memory), `sourceUpdatedAt`,
  `indexedAt`. **Deletion sync**: source gone → doc deleted by the job; access
  revoked → retrieval-time re-check hides it even before the job runs.
- `AiActivity` — append-only AI activity history.
- `AiActionProposal` — kind, payload, status proposed → approved/rejected →
  executed/failed, result; consequential effects only via execution route.
- `AiPreference` — per-user: response length, briefing style, language, memory
  enabled. Memory master switch stops indexing AND retrieval.
- `AiIndexJob` — durable indexing jobs with attempts/error.

## Retrieval design (honest, no embeddings)

1. **Query understanding** (one cheap LLM call, optional, skippable on parse):
   map the question to a JSON plan {keywords, sourceTypes, dateRange, people,
   meetingHint}. Fallback = lexical terms + parsed dates.
2. **Structured queries** for exact facts: meetings by date/title, decisions by
   status, actions by owner/status/due, events, contacts — always user-scoped.
3. **Lexical search** over AiMemoryDoc searchText (tokenized, scored: term
   frequency × idf-ish weight × recency taper × source-type weight). Exact
   identifier/date matches outrank fuzzy ones (spec: no vector drift over
   authoritative records — and we have no vectors, so exactness wins by default).
4. **Retrieval-time access re-check** for every hit (≤8) — the model never sees
   content the SQL scope alone wouldn't justify, and revocation is immediate.
5. Excerpts only into prompts; full records fetched per source type when
   composing the grounded context, all re-checked.

## Copilot protocol (SSE)

`POST /api/ai/copilot` → server-sent events:
`meta` (conversationId) → `sources` (citation cards) → `delta`* →
`done` {engine, durationMs, usage} | `error` {code, message}.
Client supports cancel (AbortController), regenerate, copy, feedback.

## Safe actions

Propose → `AiActionProposal(proposed)` → user approves → execute with fresh
permission check → `executed` + result + `AiActivity` audit. Kinds: agenda-item,
action, decision-draft, email-draft (creates an Inbox Draft only — sending stays
a separate explicit user action), meeting-brief, follow-up-proposal.
The model NEVER receives raw DB write capability; it emits typed JSON payloads
validated server-side (zod-style manual validation, like existing code).

## Injection defense

Retrieved/ingested content is DATA: wrapped in delimited blocks with an explicit
rule in the system prompt; tools/execution validate arguments server-side
regardless of model claims; citations are resolved from OUR source registry,
never from model-claimed URLs (no citation spoofing).

## Provider data handling

`z-ai-web-dev-sdk` is a managed gateway; requests carry only the retrieved
excerpts (bounded), never whole-DB dumps. Per-user daily budget
(`AI_DAILY_BUDGET`, default 200 requests) with per-request caps on excerpt
count/length. This documents the actual configuration — no training/retention
claims beyond what the operator configures.
