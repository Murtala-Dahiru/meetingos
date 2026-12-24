import { writeAudit } from "@/lib/server/audit";
import { disconnectCalendarAccount } from "@/lib/server/calendar/connections";
import { disconnectZoom } from "@/lib/server/conferencing/connections";
import { prisma } from "@/lib/server/db";
import { disconnectAccount } from "@/lib/server/inbox/accounts";
import { removeMember } from "@/lib/server/orgs/service";
import { ADDRESS_BOOKS, disconnectAddressBook } from "@/lib/server/people/address-books";
import type { SessionUser } from "@/lib/server/session";
import { filesOf, removeFiles } from "@/lib/server/stored-files";
import { createAdminSupabase } from "@/lib/server/supabase";
import { checkPassword, type SecurityResult } from "./security";

/** Taking one's data along, and leaving. */

const MOST = 20_000;

/**
 * Everything the person wrote or set up, in one file. Tokens, hashes and what
 * others wrote to them stay out; mail stays with the mail provider.
 */
export async function exportAccount(user: SessionUser): Promise<object> {
  const own = { userId: user.id };
  // One after another in small groups: the database has few connections.
  const [profile, preferences, scheduling, ai, memberships, chatProfile] = await Promise.all([
    prisma.personProfile.findUnique({ where: own }),
    prisma.accountPreference.findUnique({ where: own }),
    prisma.schedulingPreference.findUnique({ where: own }),
    prisma.aiPreference.findUnique({ where: own }),
    prisma.membership.findMany({ where: own, select: { role: true, title: true, createdAt: true, organization: { select: { name: true, personal: true } } } }),
    prisma.chatProfile.findUnique({ where: own, omit: { lastSeenAt: true, lastActiveAt: true } }),
  ]);
  const [contacts, notes, followUps, connections] = await Promise.all([
    prisma.contact.findMany({ where: { ...own, mergedIntoId: null }, take: MOST, select: { name: true, emailAddress: true, organization: true, title: true, phone: true, location: true, website: true, notes: true, isStarred: true, createdAt: true } }),
    prisma.contactNote.findMany({ where: { authorId: user.id }, take: MOST, select: { body: true, visibility: true, createdAt: true, contact: { select: { emailAddress: true } } } }),
    prisma.followUp.findMany({ where: own, take: MOST, select: { title: true, detail: true, direction: true, status: true, dueAt: true, completedAt: true, createdAt: true } }),
    Promise.all([
      prisma.connectedAccount.findMany({ where: own, select: { provider: true, emailAddress: true, createdAt: true } }),
      prisma.calendarAccount.findMany({ where: own, select: { provider: true, emailAddress: true, createdAt: true } }),
      prisma.conferencingConnection.findMany({ where: own, select: { provider: true, emailAddress: true, createdAt: true } }),
      prisma.contactConnection.findMany({ where: own, select: { provider: true, emailAddress: true, createdAt: true } }),
    ]),
  ]);
  const [events, meetings, messages, bookings] = await Promise.all([
    prisma.calendarEvent.findMany({ where: { ownerUserId: user.id, deletedAt: null, source: { not: "sync" } }, take: MOST, orderBy: { startUtc: "desc" }, select: { title: true, description: true, location: true, startUtc: true, endUtc: true, isAllDay: true, timeZone: true, status: true, participants: { select: { name: true, emailAddress: true, rsvp: true } } } }),
    prisma.meetingRecord.findMany({ where: own, take: MOST, orderBy: { createdAt: "desc" }, select: { title: true, purpose: true, status: true, scheduledStartUtc: true, prepNotes: true, createdAt: true, decisions: { select: { title: true, description: true, status: true } }, actions: { select: { title: true, description: true, status: true, dueAt: true } } } }),
    prisma.chatMessage.findMany({ where: { senderId: user.id, deletedAt: null, kind: { in: ["text", "voice"] } }, take: MOST, orderBy: { createdAt: "desc" }, select: { body: true, kind: true, createdAt: true, editedAt: true, conversation: { select: { name: true, kind: true } } } }),
    prisma.booking.findMany({ where: { organizerUserId: user.id }, take: MOST, orderBy: { createdAt: "desc" }, select: { guestName: true, guestEmail: true, status: true, eventStartUtc: true, event: { select: { endUtc: true } }, createdAt: true } }),
  ]);
  const chats = await prisma.aiConversation.findMany({ where: own, take: 2000, orderBy: { updatedAt: "desc" }, select: { title: true, createdAt: true, messages: { orderBy: { createdAt: "asc" }, select: { role: true, content: true, createdAt: true } } } });
  const [mail, calendars, conferencing, addressBooks] = connections;
  await writeAudit({ userId: user.id, action: "account.export" });
  return {
    exportedAt: new Date().toISOString(),
    about: `Up to ${MOST} entries of each kind, the newest first. Mail stays with your mail provider, and files and recordings can be downloaded where they are.`,
    account: { name: user.name, email: user.email },
    profile,
    preferences: { display: preferences, scheduling, ai, communicate: chatProfile },
    organizations: memberships,
    connections: { mail, calendars, conferencing, addressBooks },
    contacts,
    contactNotes: notes,
    followUps,
    events,
    meetings,
    bookings,
    messages,
    copilot: chats,
  };
}

export interface Leaving {
  /** Somebody else has to own these first. */
  blocking: { id: string; name: string }[];
  /** Nobody else is in them: they go too. */
  ending: { id: string; name: string }[];
}
export async function whatLeavingMeans(userId: string): Promise<Leaving> {
  const owned = await prisma.organization.findMany({
    where: { memberships: { some: { userId, role: "owner" }, none: { role: "owner", userId: { not: userId } } } },
    select: { id: true, name: true, personal: true, _count: { select: { memberships: true, suspended: true } } },
  });
  const alone = (org: (typeof owned)[number]) => org._count.memberships + org._count.suspended <= 1;
  const view = ({ id, name }: { id: string; name: string }) => ({ id, name });
  return { blocking: owned.filter((org) => !org.personal && !alone(org)).map(view), ending: owned.filter((org) => org.personal || alone(org)).map(view) };
}

/** Deletes the account and what belongs to it. There is no way back. */
export async function deleteAccount(user: SessionUser, password: string, confirm: string): Promise<SecurityResult> {
  if (confirm.trim().toLowerCase() !== user.email.toLowerCase()) return { ok: false, code: "invalid", message: "Type your email address to confirm.", field: "confirm" };
  const known = await checkPassword(user.email, password);
  if (!known.ok) return known;
  const { blocking, ending } = await whatLeavingMeans(user.id);
  if (blocking.length > 0) return { ok: false, code: "conflict", message: `You're the only owner of ${blocking.map((org) => org.name).join(", ")}. Make someone else an owner first, or delete it.` };

  // Files are remembered now: their rows go with the account.
  const [files, mailboxes, calendars, elsewhere] = await Promise.all([
    filesOf({ organizationIds: ending.map((org) => org.id), userId: user.id }),
    prisma.connectedAccount.findMany({ where: { userId: user.id }, select: { id: true } }),
    prisma.calendarAccount.findMany({ where: { userId: user.id }, select: { id: true } }),
    prisma.membership.findMany({ where: { userId: user.id, organizationId: { notIn: ending.map((org) => org.id) } }, select: { organizationId: true } }),
  ]);

  // Withdraw what other services allowed us. One that doesn't answer must not keep anybody here.
  const quietly = (what: string, work: Promise<unknown>) => work.catch((error) => console.error(`[account] ${what}`, error instanceof Error ? error.message : "failed"));
  for (const { id } of mailboxes) await quietly("mailbox", disconnectAccount(user.id, id));
  for (const { id } of calendars) await quietly("calendar", disconnectCalendarAccount(user.id, id));
  await quietly("zoom", disconnectZoom(user.id));
  for (const { id } of ADDRESS_BOOKS) await quietly("address book", disconnectAddressBook(user.id, id));
  for (const { organizationId } of elsewhere) await quietly("membership", removeMember(user.id, organizationId, user.id));

  const { error } = await createAdminSupabase().auth.admin.deleteUser(user.id);
  if (error) {
    await writeAudit({ userId: user.id, action: "account.delete", outcome: "error", metadata: { code: error.code ?? error.status } });
    return { ok: false, code: "unavailable", message: "Your connections were removed, but the account couldn't be deleted. Try again in a moment." };
  }
  // A database trigger does the same; this also covers a database without it.
  await prisma.organization.deleteMany({ where: { id: { in: ending.map((org) => org.id) } } });
  await prisma.user.deleteMany({ where: { id: user.id } });
  // Without a name: only that it happened.
  await writeAudit({ action: "account.delete" });

  await removeFiles(files);
  return { ok: true };
}
