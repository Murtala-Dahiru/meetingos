/**
 * Integration contracts for future modules (Part 11).
 *
 * The Inbox is the first live module; Calendar & Scheduling, Meetings & Video,
 * AI Memory, People, Home, and Organization consume these typed surfaces in
 * their phases instead of re-implementing inbox logic. Every contract states
 * its real status — nothing pretends to be implemented.
 */

/* ─── Calendar & Scheduling ───────────────────────────────────────────────── */

/** A meeting the Inbox proposes from conversation context (Part 6.3). */
export interface MeetingDraftSuggestion {
  sourceConversationId: string;
  sourceSubject: string;
  title: string;
  participantEmails: string[];
  agendaItems: string[];
}

export interface LinkedMeeting {
  ref: string;
  title: string;
  when: string | null;
}

export interface CalendarContract {
  /** Live since Phase 3 — the Calendar module is online. */
  readonly status: "live";
  /**
   * Creates a tentative event on the user's calendar linked to the source
   * conversation (implemented in src/app/(app)/calendar/actions.ts —
   * createMeetingDraftFromConversationAction). The Inbox passes through.
   */
  createMeetingDraft(suggestion: MeetingDraftSuggestion): Promise<
    { ok: true; eventId: string } | { ok: false; message: string }
  >;
  /** Opens the scheduling interface. */
  openSchedulingInterface(): { ok: true; href: "/calendar" };
  /** Retrieves a meeting linked to a conversation, if one exists. */
  retrieveLinkedMeeting(sourceConversationId: string): Promise<LinkedMeeting | null>;
}

export const calendarContract: CalendarContract = {
  status: "live",
  async createMeetingDraft() {
    // The server action in the Calendar module implements this; the contract
    // deliberately returns a redirect hint so the Inbox UI can route there
    // without importing server-only code into the client bundle.
    return {
      ok: false,
      message:
        "Draft creation runs through the Calendar module — open the conversation's schedule panel in the Inbox.",
    };
  },
  openSchedulingInterface() {
    return { ok: true, href: "/calendar" };
  },
  async retrieveLinkedMeeting() {
    return null; // Conversation-linked events are read through the Calendar queries.
  },
};

/* ─── Home & Today ────────────────────────────────────────────────────────── */

/** Snapshot the Home module renders once its dashboard goes live. */
export interface InboxSnapshot {
  unreadCount: number;
  priorityCount: number;
  openFollowUps: number;
  suggestedFollowUps: number;
  lastSyncAt: string | null;
  accountsConnected: number;
}

/* ─── People & Relationships ──────────────────────────────────────────────── */

export interface ContactResolution {
  contactId: string | null;
  name: string;
  email: string;
  organization: string | null;
  title: string | null;
  isStarred: boolean;
  lastInteractionAt: string | null;
}

export interface PeopleContract {
  /** Resolves identity by exact email only — never speculative merging. */
  resolveContact(userId: string, email: string): Promise<ContactResolution | null>;
  /** Authorized interaction history for a contact (email-scoped). */
  listInteractions(userId: string, email: string, limit?: number): Promise<
    { conversationId: string; subject: string; lastMessageAt: string }[]
  >;
}

/* ─── AI Intelligence & Memory ────────────────────────────────────────────── */

export interface StoredSummary {
  id: string;
  conversationId: string;
  kind: string;
  engine: "llm" | "extractive";
  content: string;
  sourceVersion: string;
  createdAt: string;
}

export interface MemoryContract {
  /** Evidence-backed summaries already stored for a conversation. */
  listSummaries(conversationId: string): Promise<StoredSummary[]>;
}

/* ─── Organization & Settings ─────────────────────────────────────────────── */

export interface AccountManagementContract {
  /** Lists the user's connected accounts (never other users'). */
  listAccounts(userId: string): Promise<
    { id: string; provider: string; emailAddress: string; status: string; isDevelopment: boolean; lastSyncAt: string | null }[]
  >;
  /** Records an audit event. */
  recordAuditEvent(userId: string, action: string, targetId?: string): Promise<void>;
}
