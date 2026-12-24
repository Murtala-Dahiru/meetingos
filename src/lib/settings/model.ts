import type { HomeLayout } from "@/lib/home-layout";

/**
 * What an account remembers about how somebody likes MeetingOS. Read and
 * written by the server and the browser alike; every value that comes from
 * storage passes through `read…`, so an old or damaged row never breaks a page.
 */

export const THEMES = ["system", "light", "dark"] as const;
export const CONTRASTS = ["normal", "more"] as const;
export const TEXT_SIZES = ["normal", "large", "larger"] as const;
export const MOTIONS = ["system", "reduced"] as const;
export const TIME_FORMATS = ["12h", "24h"] as const;
export const WEEK_STARTS = ["monday", "sunday"] as const;
export const START_PAGES = ["home", "inbox", "communicate", "calendar", "meetings"] as const;

export type StartPage = (typeof START_PAGES)[number];
export const START_PAGE_LABEL: Record<StartPage, string> = { home: "Home", inbox: "Inbox", communicate: "Communicate", calendar: "Calendar", meetings: "Meetings" };

export interface DisplayPrefs {
  theme: (typeof THEMES)[number];
  contrast: (typeof CONTRASTS)[number];
  textSize: (typeof TEXT_SIZES)[number];
  motion: (typeof MOTIONS)[number];
}
export const DEFAULT_DISPLAY: DisplayPrefs = { theme: "system", contrast: "normal", textSize: "normal", motion: "system" };

/** How somebody likes to join, see and make meetings. */
export interface MeetingPrefs {
  view: "gallery" | "speaker";
  hideSelf: boolean;
  captions: boolean;
  /** What is switched on when joining. */
  mic: boolean;
  camera: boolean;
  /** Null: whatever the system does. */
  blur: boolean | null;
  /** For meetings this person makes; each meeting can differ. */
  waitingRoom: boolean;
  guests: boolean;
}
export const DEFAULT_MEETING: MeetingPrefs = { view: "gallery", hideSelf: false, captions: true, mic: true, camera: true, blur: null, waitingRoom: true, guests: true };

export interface ChatWritingPrefs {
  /** Off: Enter starts a new line, and Ctrl or ⌘ with Enter sends. */
  enterSends: boolean;
  formatBar: boolean;
  channelOrder: "name" | "recent";
}
export const DEFAULT_CHAT: ChatWritingPrefs = { enterSends: true, formatBar: false, channelOrder: "name" };

/**
 * What the notification list tells about. Security, failed sending and broken
 * connections are not here: they always arrive.
 */
export const NOTICE_CATEGORIES = [
  { id: "invitations", label: "Meeting invitations and changes", description: "Somebody invites you, moves a meeting or cancels it." },
  { id: "responses", label: "Answers to your invitations", description: "A guest accepts, declines or might attend." },
  { id: "bookings", label: "Bookings", description: "Somebody books, asks for, moves or cancels time with you." },
  { id: "reminders", label: "Event reminders", description: "Before an event starts. When is set in Calendar." },
  { id: "followUps", label: "Follow-ups and actions", description: "Somebody gives you an action, or a follow-up is due." },
  { id: "mail", label: "Important mail", description: "New mail that looks like it needs you." },
  { id: "people", label: "Connections", description: "Somebody wants to connect with you, or accepted." },
] as const;
export type NoticeCategory = (typeof NOTICE_CATEGORIES)[number]["id"];
export type NoticePrefs = Record<NoticeCategory, { app: boolean; push: boolean }>;

type Loose = Record<string, unknown>;
const object = (value: unknown): Loose => {
  if (typeof value === "string") {
    try {
      return object(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Loose) : {};
};
const flag = (value: unknown, usual: boolean) => (typeof value === "boolean" ? value : usual);
export const oneOf = <T extends string>(value: unknown, list: readonly T[], usual: T): T => (list.includes(value as T) ? (value as T) : usual);

export function readDisplay(stored: unknown): DisplayPrefs {
  const from = object(stored);
  return {
    theme: oneOf(from.theme, THEMES, DEFAULT_DISPLAY.theme),
    contrast: oneOf(from.contrast, CONTRASTS, DEFAULT_DISPLAY.contrast),
    textSize: oneOf(from.textSize, TEXT_SIZES, DEFAULT_DISPLAY.textSize),
    motion: oneOf(from.motion, MOTIONS, DEFAULT_DISPLAY.motion),
  };
}

export function readMeeting(stored: unknown): MeetingPrefs {
  const from = object(stored);
  return {
    view: from.view === "speaker" ? "speaker" : "gallery",
    hideSelf: flag(from.hideSelf, DEFAULT_MEETING.hideSelf),
    captions: flag(from.captions, DEFAULT_MEETING.captions),
    mic: flag(from.mic, DEFAULT_MEETING.mic),
    camera: flag(from.camera, DEFAULT_MEETING.camera),
    blur: typeof from.blur === "boolean" ? from.blur : null,
    waitingRoom: flag(from.waitingRoom, DEFAULT_MEETING.waitingRoom),
    guests: flag(from.guests, DEFAULT_MEETING.guests),
  };
}

export function readChat(stored: unknown): ChatWritingPrefs {
  const from = object(stored);
  return { enterSends: flag(from.enterSends, true), formatBar: flag(from.formatBar, false), channelOrder: from.channelOrder === "recent" ? "recent" : "name" };
}

export function readNotices(stored: unknown): NoticePrefs {
  const from = object(stored);
  return Object.fromEntries(
    NOTICE_CATEGORIES.map(({ id }) => {
      const one = object(from[id]);
      return [id, { app: flag(one.app, true), push: flag(one.push, true) }];
    }),
  ) as NoticePrefs;
}

/** Everything the app shell gets with the first page. */
export interface AccountPrefs extends DisplayPrefs {
  timeFormat: "12h" | "24h";
  weekStart: "sunday" | "monday";
  startPage: StartPage;
  homeLayout: HomeLayout;
  meeting: MeetingPrefs;
  chat: ChatWritingPrefs;
}

/** What a change may contain. Parts of the groups are merged into what is stored. */
export type AccountPrefsPatch = Partial<Omit<AccountPrefs, "homeLayout" | "meeting" | "chat">> & {
  homeLayout?: Partial<HomeLayout>;
  meeting?: Partial<MeetingPrefs>;
  chat?: Partial<ChatWritingPrefs>;
  notifications?: Partial<Record<NoticeCategory, Partial<{ app: boolean; push: boolean }>>>;
};

/* ─── Rules of an organization ───────────────────────────────────────────── */

export interface OrgPolicyView {
  aiEnabled: boolean;
  guestsInMeetings: boolean;
  requireWaitingRoom: boolean;
  allowRecording: boolean;
  allowTranscription: boolean;
  contactSharing: boolean;
  /** Invitations may only go to these domains. Empty: to any. */
  inviteDomains: string[];
}
export const DEFAULT_ORG_POLICY: OrgPolicyView = { aiEnabled: true, guestsInMeetings: true, requireWaitingRoom: false, allowRecording: true, allowTranscription: true, contactSharing: true, inviteDomains: [] };

const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Domains out of what somebody typed, and what in it isn't one. */
export function parseDomains(text: string): { domains: string[]; wrong: string[] } {
  const parts = [...new Set(text.toLowerCase().split(/[\s,;]+/).map((part) => part.replace(/^@/, "")).filter(Boolean))];
  return { domains: parts.filter((part) => DOMAIN.test(part)), wrong: parts.filter((part) => !DOMAIN.test(part)) };
}

export interface OrgProfileView {
  type: string;
  description: string;
  website: string;
  country: string;
  timeZone: string;
  logo: string | null;
}
