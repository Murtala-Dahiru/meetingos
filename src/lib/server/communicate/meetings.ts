import type { MessageMeta } from "@/lib/communicate/model";
import { canSeeMeeting } from "@/lib/server/ai/memory/access";
import { createEvent } from "@/lib/server/calendar/operations";
import { prisma } from "@/lib/server/db";
import { ensureMeetingRoom } from "@/lib/server/meetings/authorization";
import { meetingAudit } from "@/lib/server/meetings/livekit";
import { done, fail, loadAccess, NO_CONVERSATION, seatsOf, type Result, type Viewer } from "./access";
import { appendSystem } from "./messages";
import { later } from "./events";
import { endCall } from "./calls";
import { createGroup, getConversation, openDirect } from "./conversations";

/**
 * From a conversation to a formal meeting. The meeting is an ordinary one,
 * made by the code Calendar and Meetings use, with its own record, room and
 * workspace. The conversation only keeps a link to it.
 */

export interface MeetingInput {
  title: string;
  /** Left out: starts now. */
  startUtc?: string;
  durationMinutes: number;
  timeZone: string;
  agenda: string[];
  /** The call that is turned into this meeting. */
  callId?: string;
}

const MAX_INVITED = 100;

export async function meetFromConversation(viewer: Viewer, conversationId: string, input: MeetingInput): Promise<Result<{ meetingId: string; joinPath: string; warnings: string[] }>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  if (!access.can.post) return fail("forbidden", "You can't start a meeting here.");
  // The meeting belongs to an organization the person is in, never to their host's.
  if (access.seat?.kind !== "member") return fail("forbidden", "Guests can join meetings here, but not start them.");
  const people = (await seatsOf(conversationId)).filter((seat) => seat.userId !== viewer.id);
  // A large channel is told about the meeting; its members aren't all put on the guest list.
  const invited = people.length <= MAX_INVITED ? people : [];
  let meetingId: string;
  let warnings: string[] = [];
  if (input.startUtc) {
    const start = new Date(input.startUtc);
    if (start.getTime() < Date.now() - 5 * 60_000) return fail("invalid", "Choose a time in the future.");
    const created = await createEvent(viewer.id, {
      title: input.title,
      videoProvider: "meetingos",
      startUtc: input.startUtc,
      endUtc: new Date(start.getTime() + input.durationMinutes * 60_000).toISOString(),
      timeZone: input.timeZone,
      participants: invited.map((person) => ({ emailAddress: person.email, name: person.name })),
      agenda: input.agenda,
      reminders: [{ kind: "minutes-before", minutesBefore: 10 }],
    });
    if (!created.ok) return fail(created.code === "duplicate" ? "conflict" : "invalid", created.message);
    warnings = created.data.warnings.map((warning) => warning.message);
    meetingId = (await prisma.meetingRecord.update({ where: { calendarEventId: created.data.eventId }, data: { organizationId: access.organizationId, chatConversationId: conversationId }, select: { id: true } })).id;
  } else {
    const record = await prisma.meetingRecord.create({
      data: {
        userId: viewer.id, organizationId: access.organizationId, origin: "instant", source: "manual", title: input.title, scheduledStartUtc: new Date(),
        agendaJson: JSON.stringify(input.agenda), chatConversationId: conversationId,
        accessPolicy: { create: { waitingRoomEnabled: true, guestsAllowed: true } },
        invitations: { create: invited.map((person) => ({ email: person.email, invitedByUserId: viewer.id })) },
      },
      select: { id: true },
    });
    meetingId = record.id;
  }
  const roomId = await ensureMeetingRoom(meetingId);
  await meetingAudit(roomId, viewer.id, "meeting.create", "success", { instant: !input.startUtc, from: "communicate" });
  const joinPath = `/meetings/join/${meetingId}`;
  await appendSystem(conversationId, viewer, { meetingId, title: input.title, startUtc: input.startUtc ?? null, endUtc: input.startUtc ? new Date(new Date(input.startUtc).getTime() + input.durationMinutes * 60_000).toISOString() : null, joinPath }, "meeting");
  if (input.callId) {
    const { count } = await prisma.chatCall.updateMany({ where: { id: input.callId, conversationId }, data: { meetingRecordId: meetingId } });
    if (count) later(() => endCall(viewer, input.callId!));
  }
  return done({ meetingId, joinPath, warnings });
}

/** Puts the confirmed results of a meeting into the conversation, when somebody asks for it. */
export async function shareRecap(viewer: Viewer, conversationId: string, meetingId: string): Promise<Result> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  if (!access.can.post) return fail("forbidden", "You can't post here.");
  if (!(await canSeeMeeting(viewer, meetingId)).allowed) return fail("not-found", "This meeting doesn't exist, or you don't have access to it.");
  const record = await prisma.meetingRecord.findUniqueOrThrow({
    where: { id: meetingId },
    select: { title: true, outcome: true, decisions: { where: { status: "approved" }, orderBy: { createdAt: "asc" }, take: 20, select: { title: true } }, actions: { where: { status: { notIn: ["proposed", "cancelled", "declined"] } }, orderBy: { createdAt: "asc" }, take: 20, select: { title: true, ownerName: true, dueAt: true } } },
  });
  const summary = record.outcome?.summary?.trim() ?? "";
  if (!summary && record.decisions.length === 0 && record.actions.length === 0) return fail("invalid", "This meeting has no confirmed summary, decisions or actions yet.");
  const meta: MessageMeta = {
    meetingId, title: record.title,
    recap: { summary: summary.slice(0, 2000), decisions: record.decisions.map((row) => row.title), actions: record.actions.map((row) => ({ title: row.title, owner: row.ownerName ?? "", due: row.dueAt?.toISOString() ?? null })) },
  };
  await appendSystem(conversationId, viewer, meta, "meeting");
  return done(undefined);
}

export interface MeetingTalk {
  /** The conversation about this meeting, if the viewer can read it. */
  conversation: { id: string; kind: string; title: string } | null;
  /** Whom "Discuss" would write to: people with an account here. */
  people: number;
  hasResults: boolean;
}

/** The people of a meeting who can be written to in this organization. */
async function talkPeople(viewer: Viewer, meetingId: string, organizationId: string): Promise<string[]> {
  const record = await prisma.meetingRecord.findUniqueOrThrow({
    where: { id: meetingId },
    select: { userId: true, calendarEvent: { select: { participants: { select: { emailAddress: true } } } }, invitations: { where: { status: { not: "revoked" } }, select: { email: true } } },
  });
  const emails = [...(record.calendarEvent?.participants ?? []).map((person) => person.emailAddress), ...record.invitations.map((invitation) => invitation.email)].map((email) => email.toLowerCase());
  const people = await prisma.user.findMany({
    where: {
      id: { not: viewer.id },
      OR: [{ id: record.userId }, { email: { in: emails }, emailVerifiedAt: { not: null } }],
      AND: { OR: [{ memberships: { some: { organizationId } } }, { chatGuestAccess: { some: { organizationId, revokedAt: null } } }] },
    },
    select: { id: true },
    take: MAX_INVITED,
  });
  return people.map((person) => person.id);
}

export async function meetingTalk(viewer: Viewer, meetingId: string, organizationId: string): Promise<Result<MeetingTalk>> {
  const seen = await canSeeMeeting(viewer, meetingId);
  if (!seen.allowed) return fail("not-found", "This meeting doesn't exist, or you don't have access to it.");
  const [record, people] = await Promise.all([
    prisma.meetingRecord.findUniqueOrThrow({ where: { id: meetingId }, select: { chatConversationId: true, outcome: { select: { summary: true } }, _count: { select: { decisions: { where: { status: "approved" } }, actions: { where: { status: { notIn: ["proposed", "cancelled", "declined"] } } } } } } }),
    talkPeople(viewer, meetingId, organizationId),
  ]);
  const conversation = record.chatConversationId ? await getConversation(viewer, record.chatConversationId) : null;
  return done({
    conversation: conversation?.ok ? { id: conversation.data.id, kind: conversation.data.kind, title: conversation.data.title } : null,
    people: people.length,
    hasResults: Boolean(record.outcome?.summary?.trim()) || record._count.decisions + record._count.actions > 0,
  });
}

/** Opens the conversation about a meeting. Without one, its people get a group, or a direct conversation if it is one person. */
export async function discussMeeting(viewer: Viewer, meetingId: string, organizationId: string): Promise<Result<{ id: string }>> {
  if (!(await canSeeMeeting(viewer, meetingId)).allowed) return fail("not-found", "This meeting doesn't exist, or you don't have access to it.");
  const record = await prisma.meetingRecord.findUniqueOrThrow({ where: { id: meetingId }, select: { title: true, chatConversationId: true, organizationId: true } });
  if (record.chatConversationId && (await loadAccess(viewer.id, record.chatConversationId))) return done({ id: record.chatConversationId });
  const people = await talkPeople(viewer, meetingId, organizationId);
  if (people.length === 0) return fail("invalid", "Nobody else in this meeting has an account in your organization.");
  if (people.length === 1) return openDirect(viewer, organizationId, people[0]!);
  const group = await createGroup(viewer, organizationId, { name: record.title.slice(0, 80), description: "", userIds: people });
  // The next person finds this group instead of starting another.
  if (group.ok) await prisma.meetingRecord.updateMany({ where: { id: meetingId, organizationId, chatConversationId: record.chatConversationId }, data: { chatConversationId: group.data.id } });
  return group;
}
