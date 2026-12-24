import type { AiSummaryKind } from "@/lib/inbox/model";

/**
 * What the Inbox offers to other modules (types only, safe to import
 * anywhere). Every entry below exists; the comment names its implementation.
 * Each call takes the signed-in user's id and never returns another user's
 * mail, so callers must pass the id from getSessionUser(), not from input.
 */

/*
 * Links into the Inbox (all check ownership again when opened):
 *   /inbox?conversation=<id>          one conversation
 *   /inbox?draft=<id>                 one draft, in the composer
 *   /inbox?view=follow-ups            all follow-ups
 *   /inbox?compose=1&to=<address>     a new message; nothing is sent
 *   /inbox?person=<address>           every conversation with one address
 */

/* ─── Home ────────────────────────────────────────────────────────────────── */

/** getInboxSnapshotForHome(userId) in lib/server/inbox/queries.ts */
export interface InboxSnapshot {
  unreadCount: number;
  priorityCount: number;
  openFollowUps: number;
  suggestedFollowUps: number;
  lastSyncAt: string | null;
  accountsConnected: number;
}

/* ─── Calendar ────────────────────────────────────────────────────────────── */

/**
 * createMeetingDraftFromConversationAction(input) in app/(app)/calendar/actions.ts
 * Creates a tentative event linked by CalendarEvent.conversationId, only after
 * the user reviewed it. It invites nobody.
 */
export interface MeetingDraftInput {
  conversationId: string;
  title: string;
  participantEmails: string[];
  agendaItems: string[];
  startUtc?: string;
  durationMinutes?: number;
  timeZone?: string;
}

/* ─── AI memory ───────────────────────────────────────────────────────────── */

/**
 * Stored results (table AISummary). A row is current only while its
 * `sourceVersion` equals the conversation's. "extractive" rows are sentences
 * from the messages, not AI output, and must be labelled that way.
 */
export interface StoredSummary {
  conversationId: string;
  kind: AiSummaryKind;
  engine: "llm" | "extractive";
  content: string;
  sourceVersion: string;
  createdAt: string;
}
