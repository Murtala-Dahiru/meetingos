import { notifyPeople } from "@/lib/server/settings/notices";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { directChats, pastMeetings } from "./timeline";
import type { PersonContext } from "@/lib/people/identity";
import { conversationsWhere, sharedMeetings, type Viewer } from "./access";
import { getContactCommitments } from "./commitments";
import { createContact } from "./contacts";
import { setLink } from "./links";
import { contactCreateSchema, fail, isValidEmail, type Result } from "./model";
import { cardOf, loadPerson, resolvePerson } from "./person";
import { upcomingMeetings } from "./upcoming";

/** What the profile card does, for whoever it shows. */

/** Adds somebody to the viewer's people with what the card shows, or brings them back from the archive. */
export async function addPerson(viewer: Viewer, ref: string, nameHint = ""): Promise<Result<{ contactId: string }>> {
  const person = await resolvePerson(viewer, ref);
  if (!person) return fail("not-found", "Person not found.");
  if (person.own) {
    await prisma.contact.update({ where: { id: person.own.id }, data: { archivedAt: null } });
    return { ok: true, contactId: person.own.id };
  }
  const card = await cardOf(viewer, person, nameHint);
  if (card.isSelf) return fail("invalid", "This is you.");
  if (!card.email || !isValidEmail(card.email)) return fail("invalid", "Their address isn't open to you. Invite them to connect instead.");
  const made = await createContact(viewer.id, contactCreateSchema.parse({
    name: card.name.slice(0, 120), emailAddress: card.email, title: (card.title ?? "").slice(0, 120), organization: (card.organization ?? "").slice(0, 160),
    phone: (card.phone ?? "").slice(0, 40), location: (card.location ?? "").slice(0, 120), website: card.website ?? "",
  }));
  if (made.ok && person.account) await setLink(viewer.id, made.contactId, person.account.user.id, true);
  return made;
}

/** Lets one person into a meeting the viewer organizes, and tells them if the viewer knows their account. */
export async function inviteToMeeting(viewer: Viewer, meetingId: string, ref: string): Promise<Result<{ told: boolean }>> {
  const [person, meeting] = await Promise.all([
    resolvePerson(viewer, ref),
    prisma.meetingRecord.findFirst({ where: { id: meetingId, userId: viewer.id, organization: { memberships: { some: { userId: viewer.id } } } }, select: { id: true, title: true, status: true } }),
  ]);
  if (!person || !meeting) return fail("not-found", "Not found.");
  if (meeting.status === "completed" || meeting.status === "cancelled") return fail("conflict", "This meeting is over.");
  const { account } = person;
  if (account?.known.relation === "self") return fail("invalid", "This is you.");
  const email = (account?.user.email ?? person.own?.emailAddress ?? person.shared?.contact.emailAddress ?? person.email ?? "").toLowerCase();
  if (!isValidEmail(email)) return fail("invalid", "This person has no valid email address.");
  await prisma.meetingInvitation.upsert({
    where: { meetingRecordId_email: { meetingRecordId: meetingId, email } },
    create: { meetingRecordId: meetingId, email, invitedByUserId: viewer.id },
    update: { status: "pending" },
  });
  if (account) {
    // Asking again replaces the earlier entry.
    const dedupeKey = `meet:${meetingId}`;
    await prisma.notification.deleteMany({ where: { userId: account.user.id, dedupeKey } });
    await notifyPeople("invitations", [{ userId: account.user.id, kind: "meeting", title: `${viewer.name} is asking you to join now`, body: meeting.title, href: `/meetings/join/${meetingId}`, dedupeKey, sourceId: meetingId }]);
  }
  await writeAudit({ userId: viewer.id, action: "meeting.invite", targetType: "meeting", targetId: meetingId });
  return { ok: true, told: account !== null };
}

const DAY = 86_400_000;

/** The few facts the card adds a moment later. */
export async function personContext(viewer: Viewer, ref: string): Promise<PersonContext | null> {
  const subject = await loadPerson(viewer, ref);
  if (!subject) return null;
  const { emails } = subject;
  const now = new Date();
  const since = new Date(now.getTime() - 400 * DAY);
  const [thread, chats, meetings, upcoming] = await Promise.all([
    emails.length ? prisma.conversation.findFirst({ where: conversationsWhere(viewer.id, emails), orderBy: { lastMessageAt: "desc" }, select: { id: true, subject: true, lastMessageAt: true } }) : null,
    directChats(viewer, emails, subject.accountId ?? null, since, now, 1),
    sharedMeetings(viewer, emails),
    upcomingMeetings(viewer, emails),
  ]);
  const [past, commitments] = await Promise.all([emails.length ? pastMeetings(viewer, emails, meetings, since, now) : [], getContactCommitments(viewer, subject, meetings)]);
  const last = [
    ...(thread ? [{ kind: "email" as const, title: thread.subject || "(no subject)", at: thread.lastMessageAt, href: `/inbox?c=${thread.id}` }] : []),
    ...(chats[0] ? [{ kind: "chat" as const, title: chats[0].title, at: chats[0].at, href: chats[0].href! }] : []),
    ...(past[0] ? [{ kind: "meeting" as const, title: past[0].title, at: past[0].at, href: past[0].href }] : []),
  ].sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  return {
    last: last ? { ...last, at: last.at.toISOString() } : null,
    next: upcoming[0] ? { title: upcoming[0].title, startUtc: upcoming[0].startUtc, href: upcoming[0].href } : null,
    openCommitments: commitments.mine.length + commitments.theirs.length + commitments.waiting.length,
  };
}
