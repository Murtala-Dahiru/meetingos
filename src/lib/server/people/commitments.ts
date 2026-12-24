import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { accountsOf, sharedMeetings, type SharedMeeting, type Subject, type Viewer } from "./access";
import { followUpInclude, followUpView, type FollowUpView } from "./followups";

/**
 * Who owes what. Ownership comes from the record: the owner's account, or a
 * name typed in a meeting where exactly one attendee has that name and that
 * attendee's address is this person's. A name alone never decides. Accepted
 * suggestions count; unconfirmed ones do not.
 */

export const OPEN_ACTION = ["assigned", "accepted", "blocked"];

export interface CommitmentView {
  key: string;
  kind: "action" | "follow-up" | "decision";
  id: string;
  title: string;
  detail: string;
  ownerName: string;
  dueAt: string | null;
  status: string;
  completedAt: string | null;
  overdue: boolean;
  /** Meeting title, or "Follow-up". */
  source: string;
  href: string | null;
  meetingId: string | null;
  /** The viewer may complete or reopen it. */
  canUpdate: boolean;
  followUp: FollowUpView | null;
}

export interface ContactCommitments {
  mine: CommitmentView[];
  theirs: CommitmentView[];
  waiting: CommitmentView[];
  completed: CommitmentView[];
  /** Approved decisions somebody is responsible for. They have no due date and are not tasks. */
  responsibilities: { id: string; title: string; ownerName: string; mine: boolean; decidedAt: string | null; meetingId: string; meetingTitle: string }[];
}

type Owned = { ownerId: string | null; ownerName: string; meetingRecordId: string };

/** Decides whose an action or decision is, within the given meetings. */
export async function ownershipIn(viewer: Viewer, emails: string[], meetings: SharedMeeting[]) {
  const eventIds = meetings.flatMap((meeting) => meeting.calendarEventId ?? []);
  const [accounts, attendees] = await Promise.all([
    accountsOf(emails),
    eventIds.length ? prisma.eventParticipant.findMany({ where: { eventId: { in: eventIds } }, select: { eventId: true, name: true, emailAddress: true } }) : [],
  ]);
  const byEvent = new Map<string, typeof attendees>();
  for (const row of attendees) byEvent.set(row.eventId, [...(byEvent.get(row.eventId) ?? []), row]);
  const eventOf = new Map(meetings.map((meeting) => [meeting.id, meeting.calendarEventId]));
  return {
    accounts,
    ownerOf(item: Owned): "mine" | "theirs" | null {
      if (item.ownerId) return item.ownerId === viewer.id ? "mine" : accounts.includes(item.ownerId) ? "theirs" : null;
      const typed = item.ownerName.trim().toLowerCase();
      if (!typed) return null;
      if (emails.includes(typed)) return "theirs";
      const namesakes = (byEvent.get(eventOf.get(item.meetingRecordId) ?? "") ?? []).filter((row) => row.name.trim().toLowerCase() === typed);
      return namesakes.length === 1 && emails.includes(namesakes[0]!.emailAddress.toLowerCase()) ? "theirs" : null;
    },
  };
}

/** Only what could belong to one of the two; the rest is decided by `ownerOf`. */
export function maybeOwnedWhere(viewer: Viewer, accounts: string[]): Prisma.MeetingActionWhereInput & Prisma.MeetingDecisionWhereInput {
  return { OR: [{ ownerId: { in: [viewer.id, ...accounts] } }, { ownerId: null, ownerName: { not: "" } }] };
}

export async function getContactCommitments(viewer: Viewer, subject: Subject, known?: SharedMeeting[]): Promise<ContactCommitments> {
  const now = new Date();
  const meetings = known ?? (await sharedMeetings(viewer, subject.emails));
  const meetingOf = new Map(meetings.map((meeting) => [meeting.id, meeting]));
  const inMeetings = { meetingRecordId: { in: [...meetingOf.keys()] } };
  const ownership = await ownershipIn(viewer, subject.emails, meetings);
  const maybe = maybeOwnedWhere(viewer, ownership.accounts);
  const [actions, decisions, followUps] = await Promise.all([
    meetings.length
      ? prisma.meetingAction.findMany({
          where: { AND: [inMeetings, maybe as Prisma.MeetingActionWhereInput], status: { in: [...OPEN_ACTION, "completed"] } },
          orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
          take: 400,
        })
      : [],
    meetings.length
      ? prisma.meetingDecision.findMany({ where: { AND: [inMeetings, maybe as Prisma.MeetingDecisionWhereInput], status: "approved" }, orderBy: { decidedAt: "desc" }, take: 60 })
      : [],
    prisma.followUp.findMany({
      where: { userId: viewer.id, contactId: subject.contact.id, status: { in: ["open", "snoozed", "done"] }, origin: { not: "ai-suggested" } },
      include: followUpInclude,
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      take: 200,
    }),
  ]);

  const entries: (CommitmentView & { side: "mine" | "theirs" | "waiting" })[] = [];
  for (const action of actions) {
    const side = ownership.ownerOf(action);
    const meeting = meetingOf.get(action.meetingRecordId);
    if (!side || !meeting) continue;
    entries.push({
      side,
      key: `action:${action.id}`,
      kind: "action",
      id: action.id,
      title: action.title,
      detail: action.status === "blocked" && action.blockedReason ? `Blocked: ${action.blockedReason}` : action.description,
      ownerName: side === "mine" ? "You" : action.ownerName,
      dueAt: action.dueAt?.toISOString() ?? null,
      status: action.status,
      completedAt: action.completedAt?.toISOString() ?? null,
      overdue: action.status !== "completed" && action.dueAt !== null && action.dueAt < now,
      source: meeting.title,
      href: `/meetings/${meeting.id}?tab=actions`,
      meetingId: meeting.id,
      canUpdate: side === "mine" || meeting.isHost,
      followUp: null,
    });
  }
  for (const row of followUps) {
    const view = followUpView(row, now);
    entries.push({
      side: view.direction,
      key: `follow-up:${row.id}`,
      kind: "follow-up",
      id: row.id,
      title: row.title,
      detail: row.detail ?? "",
      ownerName: view.direction === "mine" ? "You" : subject.contact.name,
      dueAt: view.dueAt,
      status: view.status,
      completedAt: view.completedAt,
      overdue: view.overdue,
      source: "Follow-up",
      href: row.conversationId ? `/inbox?c=${row.conversationId}` : null,
      meetingId: null,
      canUpdate: true,
      followUp: view,
    });
  }
  const done = (item: CommitmentView) => item.status === "completed" || item.status === "done";
  const byDue = (a: CommitmentView, b: CommitmentView) => (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9");
  const open = (side: string) => entries.filter((item) => item.side === side && !done(item)).sort(byDue);
  return {
    mine: open("mine"),
    theirs: open("theirs"),
    waiting: open("waiting"),
    completed: entries.filter(done).sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "")).slice(0, 30),
    responsibilities: decisions.flatMap((decision) => {
      const side = ownership.ownerOf(decision);
      if (!side) return [];
      return [
        {
          id: decision.id,
          title: decision.title,
          ownerName: side === "mine" ? "You" : decision.ownerName,
          mine: side === "mine",
          decidedAt: decision.decidedAt?.toISOString() ?? null,
          meetingId: decision.meetingRecordId,
          meetingTitle: meetingOf.get(decision.meetingRecordId)?.title ?? "",
        },
      ];
    }),
  };
}
