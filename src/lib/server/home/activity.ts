import type { ActivityPart, HomeOutcome, HomePerson, OrganizationNews } from "@/lib/home/model";
import { prisma } from "@/lib/server/db";
import { myMeetingsWhere } from "@/lib/server/meetings/hub";
import { can, organizedMeetingsWhere } from "@/lib/server/tenant";
import { DAY, type HomeContext } from "./context";

/** The people around the user, what meetings led to, and the organization. */
export async function loadActivity(context: HomeContext): Promise<ActivityPart> {
  const [people, outcomes, organization] = await Promise.all([peopleOf(context), outcomesOf(context), newsOf(context)]);
  return { people, outcomes, organization };
}

const PEOPLE = 8;

/** Whom the user meets next, wrote with last, or was in touch with lately. */
async function peopleOf(context: HomeContext): Promise<HomePerson[]> {
  const { viewer, now } = context;
  const [day, views, chats, contacts] = await Promise.all([
    context.day(),
    context.views(),
    context.chats(),
    prisma.contact.findMany({
      where: { userId: viewer.id, archivedAt: null, mergedIntoId: null, lastInteractionAt: { gte: new Date(now.getTime() - 30 * DAY), lte: now } },
      select: { id: true, name: true, emailAddress: true, lastInteractionAt: true },
      orderBy: { lastInteractionAt: "desc" },
      take: PEOPLE + 4,
    }),
  ]);
  const direct = chats.filter((chat) => chat.kind === "direct" && chat.people[0]);
  const accountOf = new Map(chats.flatMap((chat) => chat.people.flatMap((person) => (person.email ? [[person.email.toLowerCase(), person.id] as const] : []))));
  const found = new Map<string, HomePerson>();
  const add = (key: string, person: Omit<HomePerson, "key">) => {
    if (!found.has(key)) found.set(key, { key, ...person });
  };
  const until = day.after.toISOString();
  for (const view of views) {
    // A company-wide event says little about whom the user meets.
    if (view.isAllDay || view.myRsvp === "declined" || view.endUtc <= now.toISOString() || view.startUtc >= until || view.participants.length > 9) continue;
    for (const person of view.participants) {
      const email = person.emailAddress.toLowerCase();
      if (email === viewer.email || person.rsvp === "declined") continue;
      const userId = accountOf.get(email) ?? null;
      add(email, { name: person.name || person.emailAddress, ref: userId ? `u_${userId}` : email, userId, why: { kind: "meeting", at: view.startUtc, title: view.title } });
    }
  }
  for (const chat of direct.slice(0, PEOPLE)) {
    const person = chat.people[0]!;
    add(person.email?.toLowerCase() ?? person.id, { name: person.name, ref: `u_${person.id}`, userId: person.id, why: { kind: "chat", at: chat.at, title: null } });
  }
  for (const contact of contacts) {
    const email = contact.emailAddress.toLowerCase();
    if (email === viewer.email) continue;
    const userId = accountOf.get(email) ?? null;
    add(email, { name: contact.name, ref: contact.id, userId, why: { kind: "contact", at: contact.lastInteractionAt!.toISOString(), title: null } });
  }
  return [...found.values()].slice(0, PEOPLE);
}

/** Meetings of the last two weeks that left something behind. */
async function outcomesOf({ viewer, now }: HomeContext): Promise<HomeOutcome[]> {
  const records = await prisma.meetingRecord.findMany({
    where: { AND: [await myMeetingsWhere(viewer.id, viewer.email, viewer.organization.id), { status: "completed", OR: [{ scheduledStartUtc: { gte: new Date(now.getTime() - 14 * DAY), lte: now } }, { scheduledStartUtc: null, updatedAt: { gte: new Date(now.getTime() - 14 * DAY) } }] }] },
    select: { id: true, title: true, userId: true, scheduledStartUtc: true, updatedAt: true },
    orderBy: { scheduledStartUtc: { sort: "desc", nulls: "last" } },
    take: 15,
  });
  if (records.length === 0) return [];
  const meetingRecordId = { in: records.map((record) => record.id) };
  // Only what everybody in the meeting may see is counted, as in Meetings.
  const visibility = { not: "internal" };
  const [decisions, actions, recordings, outcomes] = await Promise.all([
    prisma.meetingDecision.groupBy({ by: ["meetingRecordId"], where: { meetingRecordId, visibility, status: "approved" }, _count: true }),
    prisma.meetingAction.groupBy({ by: ["meetingRecordId", "status"], where: { meetingRecordId, visibility, status: { not: "cancelled" } }, _count: true }),
    prisma.meetingRecording.findMany({ where: { status: "completed", meetingRoom: { meetingRecordId } }, select: { meetingRoom: { select: { meetingRecordId: true } } } }),
    prisma.meetingOutcome.findMany({ where: { meetingRecordId, reviewedAt: { not: null } }, select: { meetingRecordId: true } }),
  ]);
  const recorded = new Set(recordings.map((row) => row.meetingRoom.meetingRecordId));
  const reviewed = new Set(outcomes.map((row) => row.meetingRecordId));
  return records
    .map((record) => {
      const own = actions.filter((row) => row.meetingRecordId === record.id);
      return {
        id: record.id,
        title: record.title,
        at: (record.scheduledStartUtc ?? record.updatedAt).toISOString(),
        decisions: decisions.find((row) => row.meetingRecordId === record.id)?._count ?? 0,
        actions: own.reduce((sum, row) => sum + row._count, 0),
        openActions: own.filter((row) => row.status !== "completed").reduce((sum, row) => sum + row._count, 0),
        recording: recorded.has(record.id),
        toReview: record.userId === viewer.id && !reviewed.has(record.id),
      };
    })
    .filter((item) => item.decisions + item.actions > 0 || item.recording)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 4);
}

/**
 * What the active organization has to tell this member. Invitations and
 * running meetings are only counted for roles that manage them: the queries
 * are not made for anybody else.
 */
async function newsOf({ viewer, now }: HomeContext): Promise<OrganizationNews | null> {
  if (viewer.organization.personal) return null;
  const organizationId = viewer.organization.id;
  const [joined, invitations, running] = await Promise.all([
    can(viewer.role, "members.view")
      ? prisma.membership.findMany({
          where: { organizationId, userId: { not: viewer.id }, createdAt: { gte: new Date(now.getTime() - 14 * DAY) } },
          select: { createdAt: true, user: { select: { id: true, name: true } } },
          orderBy: { createdAt: "desc" },
          take: 3,
        })
      : [],
    can(viewer.role, "invitations.manage")
      ? prisma.organizationInvitation.aggregate({ where: { organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }, _count: true, _min: { expiresAt: true } })
      : null,
    can(viewer.role, "meetings.administer")
      ? prisma.meetingRoom.count({ where: { status: "active", participants: { some: { joinedAt: { not: null }, leftAt: null, removedAt: null } }, meetingRecord: { organizationId, NOT: organizedMeetingsWhere(viewer.id) } } })
      : null,
  ]);
  return {
    name: viewer.organization.name,
    joined: joined.map((row) => ({ name: row.user.name, userId: row.user.id, at: row.createdAt.toISOString() })),
    invitations: invitations ? { open: invitations._count, nextExpiry: invitations._min.expiresAt?.toISOString() ?? null } : null,
    running,
  };
}
