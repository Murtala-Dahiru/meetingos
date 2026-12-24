/**
 * Every page and every setting, once. Navigation, search and the overview are
 * made from this list. `id` of a setting is also its anchor on the page:
 * /settings/<page>#<id>.
 */

/** Who a setting belongs to, and so who may change it. */
export type Owner = "you" | "device" | "organization";

export interface SettingEntry {
  id: string;
  title: string;
  /** What people might type instead of the title. */
  words?: string;
  owner?: Owner;
  /** Is on the page for owners and admins only. */
  admin?: boolean;
  /** Isn't there in a personal workspace. */
  shared?: boolean;
}
export interface SettingsPageMeta {
  id: string;
  name: string;
  description: string;
  icon: string;
  /** Only owners and admins of an organization can open it. */
  admin?: boolean;
  /** Has no meaning in a personal workspace. */
  shared?: boolean;
  settings: SettingEntry[];
}
export interface SettingsGroup {
  id: string;
  name: string;
  pages: SettingsPageMeta[];
}

const s = (id: string, title: string, words = "", owner: Owner = "you", only: Pick<SettingEntry, "admin" | "shared"> = {}): SettingEntry => ({ id, title, words, owner, ...only });

export const SETTINGS: SettingsGroup[] = [
  {
    id: "personal",
    name: "Personal",
    pages: [
      { id: "profile", name: "Profile", description: "Your picture, name, title and how people know you.", icon: "user", settings: [s("photo", "Profile picture", "photo avatar image"), s("about", "Name and details", "username handle job title company phone website bio headline preferred name")] },
      { id: "account", name: "Account", description: "Your sign-in address, your organizations, and leaving.", icon: "id-card", settings: [s("email", "Email address", "change mail login sign-in verified"), s("organizations", "Your organizations", "membership workspace leave switch"), s("sign-out", "Sign out", "log out logout"), s("delete", "Delete account", "close remove erase")] },
      { id: "appearance", name: "Appearance", description: "Theme and the page MeetingOS opens with.", icon: "palette", settings: [s("theme", "Theme", "dark light mode colour color night"), s("start-page", "Start page", "homepage landing default open first"), s("home-layout", "Home layout", "sections customize dashboard widgets")] },
      { id: "region", name: "Language and time", description: "Time zone, time format, week and languages.", icon: "globe", settings: [s("time-zone", "Time zone", "timezone clock location utc"), s("time-format", "Time format", "12 24 hour clock am pm"), s("week-start", "First day of the week", "monday sunday calendar"), s("language", "Language", "translation english locale")] },
      { id: "accessibility", name: "Accessibility", description: "Text size, contrast, motion and captions.", icon: "accessibility", settings: [s("text-size", "Text size", "font larger zoom big"), s("contrast", "Contrast", "high readable colours"), s("motion", "Motion", "animation reduce"), s("captions", "Captions in meetings", "subtitles hearing deaf"), s("keyboard", "Keyboard", "shortcuts keys screen reader")] },
    ],
  },
  {
    id: "communication",
    name: "Communication",
    pages: [
      { id: "notifications", name: "Notifications", description: "What reaches you, where, and when it stays quiet.", icon: "bell", settings: [s("categories", "What you hear about", "alerts bell in-app push invitations bookings reminders mail follow-ups connections"), s("messages", "Messages and calls", "mentions threads direct"), s("push", "This device", "push browser desktop phone", "device"), s("sound", "Sound", "ringtone mute audio ping"), s("quiet-hours", "Quiet hours", "do not disturb night silence"), s("email-notices", "Email about bookings", "mail channel"), s("always", "What always arrives", "security critical")] },
      { id: "inbox", name: "Inbox", description: "The mailboxes MeetingOS reads and sends from.", icon: "inbox", settings: [s("mailboxes", "Email accounts", "gmail outlook connect mailbox sync"), s("mail-notices", "Mail notifications", "important")] },
      { id: "communicate", name: "Communicate", description: "Presence, writing and what others see.", icon: "messages-square", settings: [s("presence", "Presence and status", "available busy away do not disturb"), s("writing", "Writing", "enter sends formatting composer"), s("channel-order", "Channel order", "sort list"), s("read-receipts", "Read receipts", "seen privacy"), s("last-active", "Last active", "online privacy")] },
    ],
  },
  {
    id: "meetings",
    name: "Meetings and time",
    pages: [
      { id: "meetings", name: "Meetings", description: "How you join, what you see, and the meetings you make.", icon: "video", settings: [s("joining", "When you join", "microphone camera on off mute default blur background"), s("room", "In the meeting", "layout gallery speaker self view captions screen sharing chat"), s("waiting-room", "Waiting room for your meetings", "lobby admit guests"), s("guests", "Guests in your meetings", "external without account"), s("recording", "Recording and transcripts", "record captions transcription", "organization"), s("own-room", "Your meeting room", "personal link")] },
      { id: "devices", name: "Camera and sound", description: "The camera, microphone and speaker of this device.", icon: "camera", settings: [s("devices", "Camera, microphone and speaker", "webcam mic audio headset", "device"), s("test", "Test them", "check preview level sound", "device")] },
      { id: "calendar", name: "Calendar and booking", description: "Defaults for events, working hours and booking links.", icon: "calendar", settings: [s("duration", "Default length", "duration minutes event"), s("reminders", "Reminders", "alert before"), s("free-busy", "Share when you're busy", "availability colleagues free"), s("working-hours", "Working hours", "availability schedule buffer rules"), s("booking", "Booking links", "booking page meeting types public"), s("calendars", "Connected calendars", "google outlook sync")] },
    ],
  },
  {
    id: "ai",
    name: "AI and people",
    pages: [
      { id: "intelligence", name: "Intelligence", description: "How the AI writes, and what it may use.", icon: "sparkles", settings: [s("ai-status", "Whether AI is on", "provider available copilot"), s("answer-length", "Answer length", "concise detailed copilot"), s("briefing-style", "Briefings and summaries", "ai summary bullets meeting brief"), s("ai-language", "Language the AI writes in", "translate output"), s("memory", "Connected memory", "ai data index personalisation privacy"), s("ai-data", "What is sent to the AI", "privacy provider data")] },
      { id: "people", name: "People", description: "Who finds you, what they see, and your contacts.", icon: "users", settings: [s("visibility", "Who sees what", "privacy audience phone email public"), s("discoverable", "Being found", "discovery search username"), s("addresses", "Other addresses of yours", "email identity"), s("contact-sharing", "Shared contacts", "organization sharing"), s("contact-import", "Address books", "google outlook contacts import"), s("invitations", "Connection requests", "invite")] },
    ],
  },
  {
    id: "organization",
    name: "Organization",
    pages: [
      { id: "organization", name: "Organization", description: "Name, logo and details of the workspace you're in.", icon: "building", settings: [s("org-name", "Organization name", "workspace rename", "organization"), s("logo", "Logo", "brand picture", "organization"), s("details", "Details", "description website country time zone type industry", "organization"), s("new-organization", "New organization", "create workspace"), s("delete-organization", "Delete organization", "remove", "organization", { shared: true })] },
      { id: "members", name: "Members", description: "Who belongs, their roles, and invitations.", icon: "user-plus", shared: true, settings: [s("members", "Members and roles", "admin owner remove suspend title", "organization"), s("invite", "Invitations", "add invite link", "organization", { admin: true }), s("suspended", "Suspended members", "deactivate reactivate", "organization", { admin: true }), s("roles", "What each role may do", "permissions", "organization")] },
      { id: "teams", name: "Teams", description: "Groups of people inside the organization.", icon: "network", shared: true, settings: [s("teams", "Teams", "department group lead members", "organization")] },
      { id: "policies", name: "Rules", description: "What everybody in the organization may do.", icon: "scale", admin: true, settings: [s("meeting-rules", "Meetings", "policy guests waiting room recording transcription", "organization"), s("ai-rules", "AI", "policy disable artificial intelligence", "organization"), s("sharing-rules", "People", "policy contacts invite domains", "organization"), s("chat-rules", "Communicate", "policy channels retention files guests messages", "organization", { shared: true }), s("booking-rules", "Booking", "policy organization page", "organization")] },
      { id: "activity", name: "Activity", description: "Changes to members, teams and rules.", icon: "history", admin: true, shared: true, settings: [s("activity", "Activity", "audit log history", "organization")] },
    ],
  },
  {
    id: "security",
    name: "Security and privacy",
    pages: [
      { id: "security", name: "Security", description: "Password, two-step verification and your devices.", icon: "shield", settings: [s("password", "Password", "change"), s("two-step", "Two-step verification", "mfa 2fa authenticator code"), s("sessions", "Where you're signed in", "devices sign out everywhere"), s("history", "Recent security activity", "login sign-in log"), s("security-notices", "Security notifications", "alerts")] },
      { id: "privacy", name: "Privacy and data", description: "What others see, and what you can take or erase.", icon: "lock", settings: [s("overview", "What others see", "visibility"), s("export", "Download your data", "export copy gdpr"), s("erase", "Delete your data", "account deletion")] },
    ],
  },
  {
    id: "more",
    name: "More",
    pages: [
      { id: "integrations", name: "Integrations", description: "The services connected to your account.", icon: "blocks", settings: [s("mail", "Mail", "gmail outlook"), s("calendar", "Calendars", "google outlook"), s("video", "Video", "zoom google meet teams"), s("contacts", "Address books", "google outlook"), s("not-available", "Not available", "slack")] },
      { id: "billing", name: "Billing", description: "Plans and payment.", icon: "credit-card", settings: [s("plan", "Plan", "subscription invoice price payment upgrade")] },
      { id: "help", name: "Help and about", description: "Support, terms and details of this version.", icon: "help", settings: [s("support", "Help and support", "contact feedback documentation"), s("legal", "Terms and privacy", "policy cookies"), s("version", "Version", "about release"), s("system", "System information", "browser diagnostics status")] },
    ],
  },
];

export const pageHref = (pageId: string, settingId?: string) => `/settings/${pageId}${settingId ? `#${settingId}` : ""}`;

export interface Standing {
  admin: boolean;
  personal: boolean;
}
export const canOpen = (page: SettingsPageMeta, { admin, personal }: Standing): boolean => (!page.admin || admin) && !(page.shared && personal);
/** The navigation of somebody: without pages they couldn't use. */
export const groupsFor = (standing: Standing): SettingsGroup[] =>
  SETTINGS.map((group) => ({
    ...group,
    pages: group.pages
      .filter((page) => canOpen(page, standing))
      .map((page) => ({ ...page, settings: page.settings.filter((setting) => (!setting.admin || standing.admin) && !(setting.shared && standing.personal)) })),
  })).filter((group) => group.pages.length > 0);
export const findPage = (id: string): SettingsPageMeta | undefined => SETTINGS.flatMap((group) => group.pages).find((page) => page.id === id);

export interface SettingsHit {
  key: string;
  title: string;
  /** Where it is. */
  place: string;
  href: string;
  icon: string;
}

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
/** Settings that fit what was typed. Every word has to fit somewhere; titles count most. */
export function searchSettings(query: string, standing: Standing, limit = 12): SettingsHit[] {
  const words = plain(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length === 0) return [];
  const weight = (text: string, word: string, exact: number, start: number, inside: number) => {
    const parts = plain(text).split(/[^\p{L}\p{N}]+/u);
    return parts.includes(word) ? exact : parts.some((part) => part.startsWith(word)) ? start : word.length > 2 && plain(text).includes(word) ? inside : 0;
  };
  const hits: (SettingsHit & { score: number })[] = [];
  for (const group of groupsFor(standing)) {
    for (const page of group.pages) {
      const add = (key: string, title: string, place: string, href: string, more: string) => {
        let score = 0;
        for (const word of words) {
          const best = Math.max(weight(title, word, 12, 9, 4), weight(more, word, 6, 4, 2), weight(page.name, word, 3, 2, 1));
          if (best === 0) return;
          score += best;
        }
        hits.push({ key, title, place, href, icon: page.icon, score });
      };
      add(page.id, page.name, group.name, pageHref(page.id), page.description);
      for (const setting of page.settings) add(`${page.id}#${setting.id}`, setting.title, `${group.name}, ${page.name}`, pageHref(page.id, setting.id), setting.words ?? "");
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit).map(({ score: _score, ...hit }) => hit);
}
