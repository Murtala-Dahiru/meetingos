/**
 * What the server and the browser agree on for Communicate: shapes, limits
 * and the small rules both sides apply. No I/O here.
 */

export type ConversationKind = "direct" | "group" | "channel";
export type Visibility = "public" | "restricted" | "private";
export const CHANNEL_CATEGORIES = ["general", "department", "project", "announcement", "custom"] as const;
export type ChannelCategory = (typeof CHANNEL_CATEGORIES)[number];
export type NotifyLevel = "all" | "mentions" | "none";
export type MessageKind = "text" | "voice" | "system" | "call" | "meeting";
export type CallMedia = "audio" | "video";
export type CallStatus = "ringing" | "active" | "ended" | "missed" | "declined" | "cancelled";
export type Availability = "auto" | "away" | "dnd" | "offline";
export type PresenceState = "online" | "away" | "dnd" | "in-call" | "in-meeting" | "offline";

export const MAX_MESSAGE_CHARS = 12_000;
export const MAX_FILES_PER_MESSAGE = 10;
export const MAX_GROUP_MEMBERS = 250;
export const PAGE_SIZE = 40;
/** Typing and read marks are only passed around in conversations up to this size. */
export const SMALL_CONVERSATION = 50;
/** Addresses under /communicate that are not a conversation. */
export const CHAT_VIEWS = ["threads", "mentions", "saved", "calls", "search", "channels", "spaces"] as const;
export type ChatViewId = (typeof CHAT_VIEWS)[number];
export const isChatView = (value: string): value is ChatViewId => (CHAT_VIEWS as readonly string[]).includes(value);
/** An unanswered call stops ringing. */
export const RING_SECONDS = 45;

export const QUICK_REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "✅"] as const;

export interface PersonView {
  id: string;
  name: string;
  email?: string;
  guest: boolean;
  company?: string;
}

export interface MemberView extends PersonView {
  role: "admin" | "member";
  lastReadSeq: number;
  deliveredSeq: number;
  joinedAt: string;
}

export interface ConversationAbilities {
  post: boolean;
  react: boolean;
  manage: boolean;
  join: boolean;
  leave: boolean;
  addPeople: boolean;
  inviteGuests: boolean;
  mentionEveryone: boolean;
  deleteAny: boolean;
  call: boolean;
}

export interface ConversationSummary {
  id: string;
  kind: ConversationKind;
  visibility: Visibility;
  category: ChannelCategory;
  /** What this viewer calls it: the other person, the group's or channel's name. */
  title: string;
  topic: string;
  imageUrl: string | null;
  organizationId: string;
  organizationName: string;
  space: { id: string; name: string } | null;
  /** The viewer is a guest here. */
  asGuest: boolean;
  /** Somebody from outside the organization is in it. */
  external: boolean;
  archived: boolean;
  /** Direct: the other person. Groups: a few people for the picture. */
  people: PersonView[];
  memberCount: number;
  last: { seq: number; senderId: string | null; senderName: string; preview: string; at: string } | null;
  lastMessageAt: string;
  lastSeq: number;
  revision: number;
  unread: number;
  mentions: number;
  markedUnread: boolean;
  lastReadSeq: number;
  notify: NotifyLevel;
  mutedUntil: string | null;
  pinned: boolean;
  hidden: boolean;
  joined: boolean;
  call: { id: string; media: CallMedia; status: CallStatus } | null;
}

export interface ConversationDetail extends ConversationSummary {
  description: string;
  postingPolicy: "everyone" | "admins";
  invitePolicy: "everyone" | "admins";
  isDefault: boolean;
  createdAt: string;
  createdByName: string | null;
  members: MemberView[];
  can: ConversationAbilities;
}

export interface ChatFileView {
  id: string;
  purpose: "file" | "voice" | "image";
  name: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  waveform: number[];
  /** Can be shown in the browser. */
  preview: "image" | "video" | "audio" | "pdf" | null;
  removed: boolean;
  uploaderName: string;
  createdAt: string;
}

export interface ReactionView {
  emoji: string;
  count: number;
  mine: boolean;
  names: string[];
}

export interface QuoteView {
  id: string;
  seq: number;
  senderName: string;
  preview: string;
}

export interface MessageMeta {
  /** System entries. */
  event?: string;
  names?: string[];
  value?: string;
  /** Forwarded from. */
  forwarded?: { senderName: string; at: string };
  /** Calls. */
  callId?: string;
  media?: CallMedia;
  status?: CallStatus;
  durationSeconds?: number;
  /** Meetings and recaps. */
  meetingId?: string;
  title?: string;
  startUtc?: string | null;
  endUtc?: string | null;
  joinPath?: string;
  recap?: { summary: string; decisions: string[]; actions: { title: string; owner: string; due: string | null }[] };
}

export interface MessageView {
  id: string;
  conversationId: string;
  clientId: string;
  seq: number;
  revision: number;
  kind: MessageKind;
  body: string;
  meta: MessageMeta;
  senderId: string | null;
  senderName: string;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  threadRootId: string | null;
  alsoInMain: boolean;
  replyTo: QuoteView | null;
  replyCount: number;
  lastReplyAt: string | null;
  threadPeople: { id: string; name: string }[];
  resolvedAt: string | null;
  pinnedAt: string | null;
  files: ChatFileView[];
  reactions: ReactionView[];
  /** Names for the ids mentioned in the text. */
  mentions: { id: string; name: string }[];
  saved: boolean;
}

export interface MessagePage {
  messages: MessageView[];
  /** The conversation's revision this page is current with. */
  revision: number;
  hasOlder: boolean;
  hasNewer: boolean;
}

export interface ChangesPage {
  messages: MessageView[];
  revision: number;
  /** Too much happened: load the conversation again. */
  reset: boolean;
}

export interface PresenceView {
  userId: string;
  state: PresenceState;
  statusEmoji: string;
  statusText: string;
  lastActiveAt: string | null;
  /** Address of their picture; it changes with the picture. */
  photo: string | null;
  timeZone: string | null;
  /** Null when the person set no working hours. */
  working: boolean | null;
}

export interface ProfileSettings {
  availability: Availability;
  availabilityUntil: string | null;
  statusEmoji: string;
  statusText: string;
  statusUntil: string | null;
  shareLastActive: boolean;
  readReceipts: boolean;
  notifyDirect: boolean;
  notifyMentions: boolean;
  notifyThreads: boolean;
  notifyCalls: boolean;
  sound: boolean;
}

export interface PolicyView {
  createPublicChannels: "everyone" | "admins";
  createPrivateChannels: "everyone" | "admins";
  inviteGuests: "everyone" | "admins";
  mentionEveryone: "everyone" | "admins";
  deleteMessages: "own" | "admins";
  editWindowMinutes: number | null;
  retentionDays: number | null;
  maxFileMb: number;
  storageQuotaMb: number;
  aiEnabled: boolean;
}

export const DEFAULT_POLICY: PolicyView = {
  createPublicChannels: "everyone",
  createPrivateChannels: "everyone",
  inviteGuests: "admins",
  mentionEveryone: "everyone",
  deleteMessages: "own",
  editWindowMinutes: null,
  retentionDays: null,
  maxFileMb: 50,
  storageQuotaMb: 5120,
  aiEnabled: true,
};

/** `away`: the connection dropped, and there is still time to come back. */
export interface CallSeat {
  id: string;
  userId: string;
  name: string;
  status: "ringing" | "joined" | "left" | "declined" | "missed" | "removed";
  away: boolean;
}

export interface CallView {
  id: string;
  conversationId: string;
  kind: ConversationKind;
  title: string;
  /** Whoever looks at it may mute, remove and ring people. */
  host: boolean;
  media: CallMedia;
  status: CallStatus;
  startedById: string | null;
  startedByName: string;
  createdAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  meetingRecordId: string | null;
  participants: CallSeat[];
}

/**
 * News for one person's open windows. Never carries message text: a window
 * asks the server for what it may see.
 */
export type ChatEvent =
  | { k: "conv"; c: string; r: number }
  | { k: "list" }
  | { k: "gone"; c: string }
  | { k: "read"; c: string; u: string; s: number }
  | { k: "delivered"; c: string; u: string; s: number }
  | { k: "typing"; c: string; u: string; t: string | null }
  | { k: "call"; id: string; c: string }
  | { k: "notify" }
  | { k: "presence"; u: string };

/* ─── Rules used on both sides ────────────────────────────────────────────── */

/** "Design reviews!" becomes "design-reviews". Letters of any script stay. */
export function channelName(input: string): string {
  return input
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/^#+/, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export const directKeyOf = (a: string, b: string) => [a, b].sort().join(":");

export const isMuted = (seat: { mutedUntil: string | Date | null }, now = Date.now()) =>
  seat.mutedUntil !== null && new Date(seat.mutedUntil).getTime() > now;

/** Muting "until I turn it back on". */
export const FOREVER = "2999-01-01T00:00:00.000Z";

export const formatBytes = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/** Plain sentence for a system entry. */
export function describeSystem(meta: MessageMeta, actor: string): string {
  const names = (meta.names ?? []).join(", ");
  switch (meta.event) {
    case "created": return `${actor} created ${meta.value ? `#${meta.value}` : "the group"}`;
    case "added": return `${actor} added ${names}`;
    case "removed": return `${actor} removed ${names}`;
    case "joined": return `${actor} joined`;
    case "left": return `${actor} left`;
    case "renamed": return `${actor} changed the name to ${meta.value}`;
    case "topic": return meta.value ? `${actor} set the topic: ${meta.value}` : `${actor} cleared the topic`;
    case "archived": return `${actor} archived this conversation`;
    case "unarchived": return `${actor} reopened this conversation`;
    case "guest-joined": return `${actor} joined as a guest${meta.value ? ` from ${meta.value}` : ""}`;
    case "guest-removed": return `${names} no longer has guest access`;
    default: return actor;
  }
}
