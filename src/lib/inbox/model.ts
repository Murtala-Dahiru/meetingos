/**
 * Shared domain model for the Universal Inbox (Part 7 made concrete).
 *
 * Client-safe: types and constants only, no server imports. String columns in
 * the database are validated against these unions at every boundary.
 */
import { daysAway, showTime } from "@/lib/display-clock";

/* ─── Providers & accounts ────────────────────────────────────────────────── */

export type ProviderId = "dev" | "gmail" | "outlook";

export const PROVIDER_IDS: readonly ProviderId[] = ["dev", "gmail", "outlook"];

export type AccountStatus =
  | "connected"
  | "syncing"
  | "needs-reconnect"
  | "error"
  | "disconnected";

export type Folder = "inbox" | "sent";

/* ─── Views (Area B) ──────────────────────────────────────────────────────── */

export type InboxViewId =
  | "all"
  | "priority"
  | "unread"
  | "starred"
  | "drafts"
  | "sent"
  | "scheduled"
  | "snoozed"
  | "archived"
  | "follow-ups";

export const INBOX_VIEW_IDS: readonly InboxViewId[] = [
  "all",
  "priority",
  "unread",
  "starred",
  "drafts",
  "sent",
  "scheduled",
  "snoozed",
  "archived",
  "follow-ups",
];

export const VIEW_LABELS: Record<InboxViewId, string> = {
  all: "Inbox",
  priority: "Priority",
  unread: "Unread",
  starred: "Starred",
  drafts: "Drafts",
  sent: "Sent",
  scheduled: "Scheduled",
  snoozed: "Snoozed",
  archived: "Archived",
  "follow-ups": "Follow-ups",
};

/* ─── Compose & drafts ────────────────────────────────────────────────────── */

export type ComposeKind = "to" | "reply" | "reply-all" | "forward";

export type DraftState = "draft" | "scheduled" | "sending" | "sent" | "failed" | "unconfirmed";

/* ─── Intelligence ────────────────────────────────────────────────────────── */

export type PrioritySignalKind =
  | "direct-question"
  | "explicit-deadline"
  | "commitment-outstanding"
  | "awaiting-reply"
  | "unanswered-request"
  | "starred-contact"
  | "attachment-action"
  | "user-boost"
  | "user-mute";

/** Conversations at or above this score appear in the Priority view. */
export const PRIORITY_THRESHOLD = 40;

export type FollowUpOrigin = "confirmed" | "ai-suggested" | "user";

export type FollowUpStatus = "open" | "done" | "dismissed" | "snoozed";

export type AiSummaryKind =
  | "short"
  | "detailed"
  | "key-points"
  | "requests"
  | "questions"
  | "deadlines"
  | "next-steps"
  | "briefing";

/** AI features offered on a conversation, with their summary-kind cache keys. */
export const AI_SUMMARY_KINDS: readonly AiSummaryKind[] = [
  "short",
  "detailed",
  "key-points",
  "requests",
  "questions",
  "deadlines",
  "next-steps",
];

/* ─── Serializable view models (server → client) ─────────────────────────── */

export interface ParticipantView {
  name: string;
  email: string;
}

export interface PriorityReasonView {
  kind: PrioritySignalKind;
  detail: string;
}

export interface AttachmentView {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  isInline: boolean;
  /** MIME content-id for inline (cid:) references in HTML bodies. */
  contentId: string | null;
}

export interface MessageView {
  id: string;
  sentAt: string; // ISO
  from: ParticipantView;
  to: ParticipantView[];
  cc: ParticipantView[];
  bodyPlain: string;
  /** Sanitized at ingest; external images blocked at render until allowed. */
  bodyHtmlSanitized: string | null;
  snippet: string;
  isFromOwner: boolean;
  attachments: AttachmentView[];
}

export interface ConversationListItem {
  id: string;
  subject: string;
  snippet: string;
  /** Counterparty: sender for inbox threads, primary recipient for sent. */
  senderName: string;
  senderEmail: string;
  provider: ProviderId;
  accountId: string;
  folder: Folder;
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
  hasAttachments: boolean;
  priorityScore: number;
  priorityReasons: PriorityReasonView[];
  isPriority: boolean;
  priorityOverride: "boost" | "mute" | null;
  lastMessageAt: string; // ISO
  messageCount: number;
  snoozedUntil: string | null;
  openFollowUps: number;
  suggestedFollowUps: number;
  /** An AI summary of the current version exists and opens without a new request. */
  hasSummary: boolean;
  /** Search only: where the match was found when subject and sender don't show it. */
  match: { source: "message" | "attachment" | "person"; text: string } | null;
}

export interface LinkedMeetingView {
  id: string;
  title: string;
  startUtc: string;
  status: string;
}

export interface ConversationDetail {
  id: string;
  subject: string;
  provider: ProviderId;
  accountEmailAddress: string;
  isDevelopment: boolean;
  accountId: string;
  folder: Folder;
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
  snoozedUntil: string | null;
  priorityScore: number;
  priorityReasons: PriorityReasonView[];
  priorityOverride: "boost" | "mute" | null;
  messages: MessageView[];
  followUps: FollowUpView[];
  relatedContacts: ContactView[];
  /** Authorized previous interactions with the same counterparty. */
  relatedConversations: { id: string; subject: string; snippet: string; lastMessageAt: string }[];
  linkedMeetings: LinkedMeetingView[];
  /** AI results already stored for this version: shown without a new request. */
  readySummaries: AiSummaryKind[];
  /** Ids of the mailbox's own labels on it. */
  labels: string[];
  accountStatus: AccountStatus;
  sourceVersion: string;
  lastSyncAt: string | null;
}

export interface FollowUpView {
  id: string;
  origin: FollowUpOrigin;
  title: string;
  detail: string | null;
  dueAt: string | null;
  status: FollowUpStatus;
  conversationId: string | null;
  conversationSubject: string | null;
  completionNotes: string | null;
  completedAt: string | null;
}

export interface ContactView {
  id: string;
  name: string;
  email: string;
  organization: string | null;
  title: string | null;
  isStarred: boolean;
  lastInteractionAt: string | null;
}

/** A label (Gmail) or category (Outlook) the owner made at the provider. */
export interface MailLabel {
  id: string;
  name: string;
}

export interface AccountView {
  id: string;
  provider: ProviderId;
  emailAddress: string;
  displayName: string;
  status: AccountStatus;
  isDevelopment: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  /** The first synchronization has not finished yet. */
  isImporting: boolean;
  unreadCount: number;
  conversationCount: number;
  labels: MailLabel[];
}

export interface DraftView {
  id: string;
  subject: string;
  to: string[];
  cc: string[];
  bcc: string[];
  bodyPlain: string;
  state: DraftState;
  composeKind: ComposeKind;
  conversationId: string | null;
  replyToMessageId: string | null;
  accountId: string;
  /** Why the last send attempt failed or could not be confirmed. */
  errorMessage: string | null;
  updatedAt: string;
  scheduledAt: string | null;
  files: { id: string; fileName: string; sizeBytes: number }[];
}

export interface SyncStatusView {
  lastSyncAt: string | null;
  lastSyncError: string | null;
  /** True when the newest data is older than the freshness window. */
  isStale: boolean;
  messageCount: number;
}

/* ─── Helpers ─────────────────────────────────────────────────────────────── */

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

export function isInboxViewId(value: string): value is InboxViewId {
  return (INBOX_VIEW_IDS as readonly string[]).includes(value);
}

/** Compact relative time for list rows — same logic server and client. */
export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return "now";
  // Calendar-day difference (not 24h blocks): last night is "yesterday", not "0d".
  const dayDiff = -daysAway(date, now.getTime());
  if (dayDiff <= 0) {
    if (minutes < 60) return `${minutes}m`;
    return `${Math.floor(minutes / 60)}h`;
  }
  if (dayDiff === 1) return "yesterday";
  if (dayDiff < 7) return showTime(date, { weekday: "short" });
  return showTime(date, { month: "short", day: "numeric" });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
