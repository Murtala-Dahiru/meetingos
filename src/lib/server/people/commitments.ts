import { prisma } from "@/lib/server/db";
import { accessibleMeetingIds } from "@/lib/server/ai/memory/retrieval";
import { normalizeEmail } from "./model";

/**
 * Commitments & follow-ups (Phase 8, Part 10).
 *
 * Categories are derived from explicit ownership and status data only:
 *  - "i-owe": meeting actions owned by the user (ownerId) from meetings the
 *    contact took part in, plus the user's open follow-ups about the contact.
 *  - "they-owe": meeting actions with ownerName exactly matching the contact
 *    (or one of their email identities) in meetings the user can access.
 *  - "waiting": blocked actions + open follow-ups awaiting a response.
 * Overdue/upcoming/completed are status overlays on the same records, never
 * separate storage. Mutations go through the canonical writers — this module
 * only reads and links.
 */

export type CommitmentDirection = "i-owe" | "they-owe";

export interface CommitmentEntry {
  key: string;
  direction: CommitmentDirection | null;
  kind: "action" | "follow-up";
  id: string;
  title: string;
  detail: string;
  dueAt: string | null;
  status: string;
  priority?: string;
  source: string;
  meetingRecordId: string | null;
  meetingTitle: string | null;
  ownerName: string;
  updatedAt: string;
  overdue: boolean;
  upcoming: boolean;
}

export interface ContactCommitments {
  iOwe: CommitmentEntry[];
  theyOwe: CommitmentEntry[];
  waiting: CommitmentEntry[];
  completed: CommitmentEntry[];
  openFollowUps: CommitmentEntry[];
}

export async function getContactCommitments(
  user: { id: string; email: string; name: string },
  contactId: string,
): Promise<ContactCommitments | null> {
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, userId: user.id },
    include: { identities: { where: { kind: "email" } } },
  });
  if (!contact) return null;

  const emails = [normalizeEmail(contact.emailAddress), ...contact.identities.map((i) => i.value)];
  const now = new Date();
  const ownerVariants = [contact.name, ...emails];

  // Meetings the user can access where this contact participated.
  const scope = await accessibleMeetingIds(user);
  const allIds = [...scope.ownIds, ...scope.foreign.keys()];
  const relatedMeetingIds = allIds.length
    ? (
        await prisma.meetingRecord.findMany({
          where: {
            id: { in: allIds },
            OR: [
              { calendarEvent: { participants: { some: { emailAddress: { in: emails } } } } },
              { invitations: { some: { email: { in: emails } } } },
            ],
          },
          select: { id: true, title: true },
        })
      ).map((m) => m.id)
    : [];
  const roomMatches = allIds.length
    ? await prisma.meetingParticipant.findMany({
        where: {
          meetingRoom: { meetingRecordId: { in: allIds } },
          userId: { not: null },
          user: { email: { in: emails } },
        },
        select: { meetingRoom: { select: { meetingRecordId: true } } },
      })
    : [];
  const meetingIds = [...new Set([...relatedMeetingIds, ...roomMatches.map((r) => r.meetingRoom.meetingRecordId)])];
  const entries: CommitmentEntry[] = [];
  const decorate = (
    entry: Omit<CommitmentEntry, "overdue" | "upcoming" | "key">,
  ): CommitmentEntry => {
    const due = entry.dueAt ? new Date(entry.dueAt) : null;
    const active = !["completed", "cancelled", "done", "dismissed"].includes(entry.status);
    return {
      ...entry,
      key: `${entry.kind}:${entry.id}`,
      overdue: active && due != null && due < now,
      upcoming: active && due != null && due >= now,
    };
  };

  if (meetingIds.length) {
    const actions = await prisma.meetingAction.findMany({
      where: { meetingRecordId: { in: meetingIds } },
      include: { meetingRecord: { select: { id: true, title: true } } },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
      take: 150,
    });
    for (const action of actions) {
      const ownerMatchesContact = ownerVariants.includes(action.ownerName?.trim() ?? "");
      const ownerIsUser = action.ownerId === user.id || action.ownerName === user.name;
      if (!ownerMatchesContact && !ownerIsUser) continue;
      entries.push(
        decorate({
          direction: ownerMatchesContact ? "they-owe" : "i-owe",
          kind: "action",
          id: action.id,
          title: action.title,
          detail: action.description,
          dueAt: action.dueAt?.toISOString() ?? null,
          status: action.status,
          priority: action.priority,
          source: "Meeting action",
          meetingRecordId: action.meetingRecord.id,
          meetingTitle: action.meetingRecord.title,
          ownerName: action.ownerName || "Unassigned",
          updatedAt: action.updatedAt.toISOString(),
        }),
      );
    }
  }

  const followUps = await prisma.followUp.findMany({
    where: { userId: user.id, contactId: contact.id },
    orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
    take: 60,
  });
  for (const f of followUps) {
    entries.push(
      decorate({
        direction: "i-owe",
        kind: "follow-up",
        id: f.id,
        title: f.title,
        detail: f.detail ?? "",
        dueAt: f.dueAt?.toISOString() ?? null,
        status: f.status,
        source: f.origin === "user" ? "Follow-up" : f.origin === "confirmed" ? "Confirmed follow-up" : "Suggested follow-up",
        meetingRecordId: null,
        meetingTitle: null,
        ownerName: user.name,
        updatedAt: f.updatedAt.toISOString(),
      }),
    );
  }

  const isDone = (e: CommitmentEntry) => ["completed", "done", "dismissed", "cancelled"].includes(e.status);
  const isOpen = (e: CommitmentEntry) => !isDone(e);

  return {
    iOwe: entries.filter((e) => isOpen(e) && e.direction === "i-owe" && e.status !== "blocked"),
    theyOwe: entries.filter((e) => isOpen(e) && e.direction === "they-owe" && e.status !== "blocked"),
    waiting: entries.filter((e) => isOpen(e) && (e.status === "blocked" || e.kind === "follow-up" && e.status === "snoozed")),
    completed: entries.filter((e) => isDone(e)).slice(0, 12),
    openFollowUps: entries.filter((e) => e.kind === "follow-up" && isOpen(e)),
  };
}
