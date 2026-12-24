/** What the Meetings Hub shows. Built on the server, one entry per canonical meeting. */

export interface HubPerson {
  name: string;
  /** "needs-action" | "accepted" | "declined" | "tentative"; null once they took part. */
  rsvp: string | null;
  /** Their address on the invitation, which opens their profile. Null once they took part. */
  email: string | null;
}

export interface HubMeeting {
  id: string;
  title: string;
  purpose: string;
  kindLabel: string;
  state: "live" | "upcoming" | "ended" | "cancelled" | "missed";
  startUtc: string | null;
  endUtc: string | null;
  organizerName: string;
  isOrganizer: boolean;
  personal: boolean;
  /** The viewer's own invitation in Calendar, if they were invited. */
  invitation: { eventId: string; answered: boolean } | null;
  recurring: boolean;
  seriesKey: string | null;
  agenda: string[];
  people: HubPerson[];
  inRoom: number;
  outcomes: { decisions: number; actions: number; openActions: number; recordings: number; reviewed: boolean };
}

export interface HubAction {
  id: string;
  title: string;
  dueAt: string | null;
  status: string;
  meetingId: string;
  meetingTitle: string;
}

export interface HubApproval {
  id: string;
  title: string;
  proposedByName: string;
  meetingId: string;
  meetingTitle: string;
}

export interface HubSeries {
  key: string;
  title: string;
  rule: string;
  organizerName: string;
  next: { id: string; startUtc: string } | null;
  past: { id: string; startUtc: string | null; decisions: number; actions: number }[];
  openActions: number;
}

export interface HubData {
  live: HubMeeting[];
  upcoming: HubMeeting[];
  history: HubMeeting[];
  series: HubSeries[];
  myActions: HubAction[];
  approvals: HubApproval[];
  personalJoinPath: string | null;
  templates: { id: string; label: string; topics: number }[];
}
