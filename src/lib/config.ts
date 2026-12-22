import {
  Bell,
  Blocks,
  Brain,
  Building2,
  Calendar,
  CalendarClock,
  CalendarDays,
  House,
  Inbox,
  Mail,
  MessageSquare,
  MessagesSquare,
  Palette,
  ShieldCheck,
  User,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react";
import { routes } from "@/lib/routes";

/* ─── Product modules ─────────────────────────────────────────────────────── */

export type ModuleId = "home" | "inbox" | "calendar" | "meetings" | "memory" | "people";

export interface ModuleMeta {
  id: ModuleId;
  /** Short name used in the sidebar. */
  name: string;
  /** Full product name used in marketing and page headers. */
  fullName: string;
  href: string;
  /** One-line value statement (marketing copy). */
  tagline: string;
  /** What this module will offer once implemented (used by app page shells). */
  summary: string;
  icon: LucideIcon;
}

export const modules: ModuleMeta[] = [
  {
    id: "home",
    name: "Home",
    fullName: "Home & Today",
    href: routes.app.home,
    tagline: "Your day, assembled — agenda, priorities, and follow-ups in one view.",
    summary:
      "A calm daily surface that gathers today's meetings, unread conversations, and outstanding follow-ups from every module.",
    icon: House,
  },
  {
    id: "inbox",
    name: "Inbox",
    fullName: "Universal Inbox",
    href: routes.app.inbox,
    tagline: "Email, chat, and meeting follow-ups converge into one triage flow.",
    summary:
      "One inbox for Gmail, Outlook, and Slack conversations with AI summaries, reply drafts, and clear follow-up tracking.",
    icon: Inbox,
  },
  {
    id: "calendar",
    name: "Calendar",
    fullName: "Calendar & Scheduling",
    href: routes.app.calendar,
    tagline: "Scheduling that understands your time, energy, and relationships.",
    summary:
      "Unified calendars, availability sharing, smart scheduling suggestions, and meeting preparation built into every event.",
    icon: CalendarDays,
  },
  {
    id: "meetings",
    name: "Meetings",
    fullName: "Meetings & Video",
    href: routes.app.meetings,
    tagline: "Native video meetings with agenda, notes, and recording in one place.",
    summary:
      "Start or join native video meetings with shared agendas, collaborative notes, transcript, and recording.",
    icon: Video,
  },
  {
    id: "memory",
    name: "Intelligence",
    fullName: "AI Intelligence & Memory",
    href: routes.app.memory,
    tagline: "Evidence-based AI across everything you do — grounded, cited, and under your control.",
    summary:
      "Ask MeetingOS about meetings, decisions, and commitments; search your connected memory; and prepare for what's next with cited, trustworthy answers.",
    icon: Brain,
  },
  {
    id: "people",
    name: "People",
    fullName: "People & Relationships",
    href: routes.app.people,
    tagline: "Context for every person you meet with — history, threads, next step.",
    summary:
      "A living record of everyone you work with: past meetings, open threads, commitments, and suggested next steps.",
    icon: Users,
  },
];

export function getModule(id: ModuleId): ModuleMeta {
  const meta = modules.find((item) => item.id === id);
  if (!meta) throw new Error(`Unknown module: ${id}`);
  return meta;
}

/* ─── Integrations ────────────────────────────────────────────────────────── */

export type IntegrationStatus = "planned" | "in-development";

export interface IntegrationMeta {
  id: string;
  name: string;
  category: "Email" | "Calendar" | "Video" | "Chat";
  description: string;
  status: IntegrationStatus;
  icon: LucideIcon;
}

/**
 * Every third-party integration in Phase 1 is planned — none are implemented.
 * Native video meetings, scheduling, and AI memory ship as first-party
 * features and do not require these connections.
 */
export const integrations: IntegrationMeta[] = [
  {
    id: "gmail",
    name: "Gmail",
    category: "Email",
    description: "Bring Gmail conversations and follow-ups into the Universal Inbox.",
    status: "planned",
    icon: Mail,
  },
  {
    id: "outlook",
    name: "Outlook",
    category: "Email",
    description: "Sync Outlook mail so every thread lives beside your meetings.",
    status: "planned",
    icon: Mail,
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    category: "Calendar",
    description: "See and schedule across Google Calendars from one place.",
    status: "planned",
    icon: Calendar,
  },
  {
    id: "zoom",
    name: "Zoom",
    category: "Video",
    description: "Join and schedule Zoom meetings with workspace context attached.",
    status: "planned",
    icon: Video,
  },
  {
    id: "google-meet",
    name: "Google Meet",
    category: "Video",
    description: "Launch Meet calls that carry agenda and notes with them.",
    status: "planned",
    icon: Video,
  },
  {
    id: "microsoft-teams",
    name: "Microsoft Teams",
    category: "Video",
    description: "Connect Teams meetings to the MeetingOS workspace.",
    status: "planned",
    icon: MessagesSquare,
  },
  {
    id: "slack",
    name: "Slack",
    category: "Chat",
    description: "Track Slack threads and turn them into meeting follow-ups.",
    status: "planned",
    icon: MessageSquare,
  },
];

/* ─── Shared option lists ─────────────────────────────────────────────────── */

export const profileRoles = [
  "Leadership",
  "Product",
  "Engineering",
  "Design",
  "Marketing",
  "Sales",
  "Customer Success",
  "Operations",
  "Consulting",
  "Other",
];

export const timezones = [
  "UTC",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Madrid",
  "Europe/Warsaw",
  "Europe/Istanbul",
  "Africa/Lagos",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Bangkok",
  "Asia/Singapore",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Australia/Sydney",
  "Pacific/Auckland",
];

/** "Asia/Kolkata" → "Asia / Kolkata" */
export function formatTimezoneLabel(zone: string): string {
  return zone.replace(/_/g, " ").replace("/", " / ");
}

export const organizationTypes = [
  "Company",
  "Team within a company",
  "Agency or consultancy",
  "Community or non-profit",
  "Other",
];

/* ─── Settings navigation ─────────────────────────────────────────────────── */

export interface SettingsSectionMeta {
  id: string;
  name: string;
  href: string;
  description: string;
  icon: LucideIcon;
}

export const settingsSections: SettingsSectionMeta[] = [
  {
    id: "profile",
    name: "Profile",
    href: routes.settings.profile,
    description: "Your name, contact details, and time zone.",
    icon: User,
  },
  {
    id: "appearance",
    name: "Appearance",
    href: routes.settings.appearance,
    description: "Time format, calendar week, and display preferences.",
    icon: Palette,
  },
  {
    id: "notifications",
    name: "Notifications",
    href: routes.settings.notifications,
    description: "Choose what MeetingOS nudges you about.",
    icon: Bell,
  },
  {
    id: "organization",
    name: "Organization",
    href: routes.settings.organization,
    description: "Workspace name, type, and organization settings.",
    icon: Building2,
  },
  {
    id: "members",
    name: "Members",
    href: routes.settings.members,
    description: "Invite teammates and manage their access.",
    icon: Users,
  },
  {
    id: "integrations",
    name: "Integrations",
    href: routes.settings.integrations,
    description: "Connect the tools your team already uses.",
    icon: Blocks,
  },
  {
    id: "security",
    name: "Security",
    href: routes.settings.security,
    description: "Sessions, sign-in history, and safety controls.",
    icon: ShieldCheck,
  },
  {
    id: "scheduling",
    name: "Scheduling",
    href: routes.settings.scheduling,
    description: "Availability, meeting types, and your booking page.",
    icon: CalendarClock,
  },
];
