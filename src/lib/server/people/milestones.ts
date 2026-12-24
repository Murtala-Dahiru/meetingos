import { eventHref } from "@/lib/calendar/model";
import { visibleEventsWhere } from "@/lib/server/calendar/queries";
import { prisma } from "@/lib/server/db";
import type { Subject, Viewer } from "./access";
import type { TimelineEvent } from "./timeline";

type Draft = Omit<TimelineEvent, "at" | "organization"> & { at: Date };

/** Turning points with one person: first contact, connecting, a new shared workplace. */
export async function getMilestones(viewer: Viewer, subject: Subject): Promise<Draft[]> {
  const { contact, emails, accountId } = subject;
  const own = contact.userId === viewer.id;
  const between = accountId ? [{ inviterId: viewer.id, acceptedById: accountId }, { inviterId: accountId, acceptedById: viewer.id }] : [];
  const [mail, event, invitations, workplaces] = await Promise.all([
    emails.length
      ? prisma.message.findFirst({
          where: { conversation: { userId: viewer.id }, participants: { some: { emailAddress: { in: emails } } } },
          orderBy: { sentAt: "asc" },
          select: { sentAt: true, conversationId: true, conversation: { select: { subject: true } } },
        })
      : null,
    emails.length
      ? prisma.calendarEvent.findFirst({
          where: { AND: [await visibleEventsWhere(viewer.id, viewer.email.toLowerCase()), { participants: { some: { emailAddress: { in: emails } } } }], status: "confirmed", endUtc: { lte: new Date() } },
          orderBy: { startUtc: "asc" },
          select: { id: true, title: true, startUtc: true },
        })
      : null,
    prisma.contactInvitation.findMany({
      where: { OR: [...(own ? [{ inviterId: viewer.id, contactId: contact.id }] : []), ...between, { id: "-" }] },
      select: { id: true, inviterId: true, createdAt: true, confirmedAt: true, endedAt: true },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    accountId
      ? prisma.organization.findMany({
          where: { personal: false, AND: [viewer.id, accountId].map((userId) => ({ memberships: { some: { userId } } })) },
          select: { id: true, name: true, memberships: { where: { userId: { in: [viewer.id, accountId] } }, select: { userId: true, createdAt: true } } },
        })
      : [],
  ]);
  const first = contact.name.split(" ")[0]!;
  const row = (key: string, at: Date, title: string, description: string, source: string, href: string | null): Draft => ({ key: `milestone:${key}`, type: "milestone", at, title, description, source, href, status: null });
  const met = event && (!mail || event.startUtc < mail.sentAt) ? event : null;
  return [
    ...(met ? [row("first", met.startUtc, "First contact", `The meeting “${met.title}”`, "Calendar", eventHref(met.id, met.startUtc))] : []),
    ...(mail && !met ? [row("first", mail.sentAt, "First contact", `The email “${mail.conversation.subject || "(no subject)"}”`, "Inbox", `/inbox?c=${mail.conversationId}`)] : []),
    ...(own ? [row("added", contact.createdAt, "Added to your people", "", "People", null)] : []),
    ...invitations.flatMap((item) => [
      ...(item.inviterId === viewer.id ? [row(`invited:${item.id}`, item.createdAt, `You invited ${first} to connect`, "", "Invitations", "/people/invitations")] : []),
      ...(item.confirmedAt ? [row(`connected:${item.id}`, item.confirmedAt, "You connected", item.inviterId === viewer.id ? `${first} accepted your invitation` : `You accepted ${first}'s invitation`, "Invitations", "/people/invitations")] : []),
      ...(item.endedAt ? [row(`ended:${item.id}`, item.endedAt, "The connection ended", "", "Invitations", null)] : []),
    ]),
    ...workplaces.map((item) => {
      const later = item.memberships.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
      return row(`org:${item.id}`, later.createdAt, later.userId === viewer.id ? `You joined ${item.name}` : `${first} joined ${item.name}`, "You work there together since then", "Organization", `/people/workspace/${item.id}`);
    }),
  ];
}

/** Coming meetings, on the day somebody planned them. Past ones appear on the day they took place. */
export async function scheduledMeetings(viewer: Viewer, emails: string[], now: Date): Promise<Draft[]> {
  if (emails.length === 0) return [];
  const rows = await prisma.calendarEvent.findMany({
    where: { AND: [await visibleEventsWhere(viewer.id, viewer.email.toLowerCase()), { participants: { some: { emailAddress: { in: emails } } } }], status: "confirmed", startUtc: { gt: now } },
    orderBy: { createdAt: "desc" },
    take: 60,
    select: { id: true, title: true, startUtc: true, createdAt: true, meetingRecord: { select: { id: true } }, recurrenceFreq: true },
  });
  return rows.map((row) => ({
    key: `scheduled:${row.id}`,
    type: "meeting",
    at: row.createdAt,
    title: `Meeting scheduled: ${row.title}`,
    description: "",
    source: "Calendar",
    href: row.meetingRecord && !row.recurrenceFreq ? `/meetings/${row.meetingRecord.id}` : eventHref(row.id, row.startUtc),
    status: "scheduled",
  }));
}
