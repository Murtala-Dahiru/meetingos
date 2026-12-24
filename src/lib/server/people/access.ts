import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { isHostRole } from "@/lib/server/meetings/authorization";
import { organizedMeetingsWhere } from "@/lib/server/tenant";
import { meetingIdsWith } from "@/lib/server/invited-to";
import { normalizeEmail } from "./model";

/**
 * What a user may see about a person. A contact belongs to one user; the
 * meetings around it belong to somebody, and seeing the contact gives no
 * right to them. Meetings follow the ladder of `resolveWorkspaceAccess`, as
 * one query, so lists cannot show what opening the meeting would refuse.
 */

export interface Viewer {
  id: string;
  email: string;
  name: string;
}

/** A contact of this user, with every address that means this person. */
export async function loadSubject(userId: string, contactId: string) {
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, userId },
    include: {
      identities: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
      affiliations: { include: { organization: { select: { id: true, name: true } } }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
    },
  });
  if (!contact) return null;
  return { contact, emails: emailsOf(contact) };
}
export type Subject = NonNullable<Awaited<ReturnType<typeof loadSubject>>> & {
  /** Their account, when the viewer knows it. */
  accountId?: string | null;
};

export function emailsOf(contact: { emailAddress: string; identities: { kind: string; value: string }[] }): string[] {
  return [
    ...new Set([normalizeEmail(contact.emailAddress), ...contact.identities.filter((item) => item.kind === "email").map((item) => normalizeEmail(item.value))]),
  ];
}

/** Accounts registered with one of these addresses: how an action's owner is recognized. */
export async function accountsOf(emails: string[]): Promise<string[]> {
  if (emails.length === 0) return [];
  return (await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } })).map((user) => user.id);
}

/** Meetings this user takes part in and may open right now. */
export async function visibleMeetingsWhere(viewer: { id: string; email: string }): Promise<Prisma.MeetingRecordWhereInput> {
  return { OR: [organizedMeetingsWhere(viewer.id), { id: { in: await meetingIdsWith(viewer, { declined: true }) } }] };
}

/** Meetings one of these addresses organizes, is invited to, or took part in. */
export function involvesWhere(emails: string[]): Prisma.MeetingRecordWhereInput {
  return {
    OR: [
      { calendarEvent: { participants: { some: { emailAddress: { in: emails } } } } },
      { invitations: { some: { email: { in: emails }, status: { not: "revoked" } } } },
      { room: { participants: { some: { joinedAt: { not: null }, user: { email: { in: emails } } } } } },
      { user: { email: { in: emails } } },
    ],
  };
}

const sharedMeetingSelect = {
  id: true,
  title: true,
  purpose: true,
  status: true,
  origin: true,
  meetingKind: true,
  userId: true,
  calendarEventId: true,
  scheduledStartUtc: true,
  createdAt: true,
  series: { select: { title: true } },
} satisfies Prisma.MeetingRecordSelect;

export interface SharedMeeting extends Prisma.MeetingRecordGetPayload<{ select: typeof sharedMeetingSelect }> {
  /** Hosts also see files marked "hosts only". */
  isHost: boolean;
  /** When it took or takes place. */
  at: Date;
}

/** The newest meetings the viewer and this person share, access checked. */
export async function sharedMeetings(viewer: Viewer, emails: string[], limit = 400): Promise<SharedMeeting[]> {
  if (emails.length === 0) return [];
  const where = { AND: [await visibleMeetingsWhere(viewer), involvesWhere(emails)] };
  const [rows, seats] = await Promise.all([
    prisma.meetingRecord.findMany({ where, select: sharedMeetingSelect, orderBy: [{ scheduledStartUtc: { sort: "desc", nulls: "last" } }, { id: "desc" }], take: limit }),
    prisma.meetingParticipant.findMany({
      where: { userId: viewer.id, removedAt: null, meetingRoom: { meetingRecord: where } },
      select: { role: true, meetingRoom: { select: { meetingRecordId: true } } },
    }),
  ]);
  const hosting = new Set(seats.filter((seat) => isHostRole(seat.role)).map((seat) => seat.meetingRoom.meetingRecordId));
  return rows.map((row) => ({ ...row, isHost: row.userId === viewer.id || hosting.has(row.id), at: row.scheduledStartUtc ?? row.createdAt }));
}

/** Files of these meetings the viewer may open. */
export function visibleDocumentsWhere(meetings: SharedMeeting[]): Prisma.MeetingDocumentWhereInput {
  return {
    OR: [
      { meetingRecordId: { in: meetings.map((item) => item.id) }, accessLevel: { not: "hosts" } },
      { meetingRecordId: { in: meetings.filter((item) => item.isHost).map((item) => item.id) } },
    ],
  };
}

/** Threads in the user's own mailboxes with one of these addresses on them. */
export function conversationsWhere(userId: string, emails: string[]): Prisma.ConversationWhereInput {
  return { userId, messages: { some: { participants: { some: { emailAddress: { in: emails } } } } } };
}
