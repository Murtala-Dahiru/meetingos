import { notifyPeople } from "@/lib/server/settings/notices";
import { randomBytes } from "node:crypto";
import type { ContactInvitation, Prisma } from "@prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { sendCalendarMail, type MailOutcome } from "@/lib/server/calendar/mail";
import { appUrl } from "@/lib/server/calendar/context";
import { prisma } from "@/lib/server/db";
import { hashInviteToken } from "@/lib/server/orgs/service";
import { sharedRateLimit } from "@/lib/server/shared-rate-limit";
import type { Viewer } from "./access";
import { isUniqueViolation, TX } from "./contacts";
import { ownersOfEmails } from "./identities";
import { fail, isValidEmail, normalizeEmail, type Result } from "./model";
import { resolvePerson } from "./person";
import { profilesOf } from "./profiles";
import { accountsByEmail } from "./visibility";

/**
 * Invitations to connect. Both sides have to agree, so nobody becomes a
 * connection by being in an address book.
 *
 * The link is shown once and only its hash is stored; it works once and
 * expires. An invitation counts at once for the account that proved the
 * invited address. Whoever opens the link with another account may accept,
 * too, but the inviter has to confirm that this is the person they meant:
 * a forwarded mail proves nothing. The inviter is never told whether an
 * address has an account.
 */

export const INVITE_DAYS = 14;
const DAILY_LIMIT = 40;
const GONE = "This invitation has expired or was withdrawn.";

export type InvitationStatus = "pending" | "to-confirm" | "accepted" | "declined" | "expired" | "withdrawn" | "ended";

const statusOf = (row: Pick<ContactInvitation, "endedAt" | "confirmedAt" | "acceptedAt" | "declinedAt" | "revokedAt" | "expiresAt">): InvitationStatus =>
  row.endedAt ? "ended" : row.confirmedAt ? "accepted" : row.declinedAt ? "declined" : row.revokedAt ? "withdrawn" : row.acceptedAt ? "to-confirm" : row.expiresAt <= new Date() ? "expired" : "pending";

export interface SentInvitation {
  id: string;
  name: string;
  /** Null when the inviter chose an account whose address they may not see. */
  email: string | null;
  status: InvitationStatus;
  delivery: string;
  sentAt: string | null;
  createdAt: string;
  expiresAt: string;
  contactId: string | null;
  /** Who accepted, for the inviter to confirm. */
  acceptedBy: { name: string; email: string } | null;
}

export interface ReceivedInvitation {
  id: string;
  from: string;
  fromEmail: string;
  message: string;
  createdAt: string;
  expiresAt: string;
}

const sentView = (row: ContactInvitation & { acceptedBy: { name: string } | null }): SentInvitation => ({
  id: row.id,
  name: row.name,
  email: row.personId && !row.confirmedAt ? null : row.email,
  status: statusOf(row),
  delivery: row.delivery,
  sentAt: row.sentAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  contactId: row.contactId,
  acceptedBy: row.acceptedBy && row.acceptedEmail && !(row.personId && !row.confirmedAt) ? { name: row.acceptedBy.name, email: row.acceptedEmail } : null,
});

const alive = (now = new Date()): Prisma.ContactInvitationWhereInput => ({ acceptedAt: null, declinedAt: null, revokedAt: null, expiresAt: { gt: now } });
const between = (a: string, b: string): Prisma.ContactInvitationWhereInput => ({ confirmedAt: { not: null }, endedAt: null, OR: [{ inviterId: a, acceptedById: b }, { inviterId: b, acceptedById: a }] });

export interface InviteOutcome {
  invitation: SentInvitation;
  /** The link to pass on. Only given now, and never for an account whose address is hidden. */
  link: string | null;
  mail: MailOutcome | null;
}

/** `send`: also mail it from the inviter's own mailbox. */
export async function inviteToConnect(viewer: Viewer, ref: string, input: { message: string; name?: string; send: boolean }): Promise<Result<InviteOutcome>> {
  const person = await resolvePerson(viewer, ref);
  if (!person) return fail("not-found", "Person not found.");
  const { account, own, shared } = person;
  if (account?.known.relation === "self") return fail("invalid", "This is you.");
  if (account && (await prisma.contactInvitation.count({ where: between(viewer.id, account.user.id) })) > 0) return fail("conflict", "You are already connected.");
  const open = own?.emailAddress ?? shared?.contact.emailAddress ?? person.email;
  // An account chosen by its card, with an address that is not open to the viewer.
  const hidden = !open && account !== null && !(await addressOpen(viewer, account.user.email));
  const email = normalizeEmail(open ?? account!.user.email);
  if (!isValidEmail(email)) return fail("invalid", "This person has no valid email address.");
  if (email === normalizeEmail(viewer.email)) return fail("invalid", "This is your own address.");
  if (!(await sharedRateLimit(`connect:${viewer.id}`, DAILY_LIMIT, 86_400_000))) return fail("forbidden", `You can send ${DAILY_LIMIT} invitations a day. Try again tomorrow.`);

  const token = randomBytes(32).toString("base64url");
  const personId = hidden ? account!.user.id : null;
  const target: Prisma.ContactInvitationWhereInput = personId ? { personId } : { email, personId: null };
  const row = await prisma.$transaction(async (tx) => {
    // One live invitation per person: a new one replaces the last.
    await tx.contactInvitation.updateMany({ where: { inviterId: viewer.id, ...target, ...alive() }, data: { revokedAt: new Date() } });
    return tx.contactInvitation.create({
      data: {
        inviterId: viewer.id,
        contactId: own?.id ?? null,
        email,
        personId,
        name: (account?.user.name ?? own?.name ?? shared?.contact.name ?? input.name ?? "").slice(0, 120),
        message: input.message.trim().slice(0, 500),
        tokenHash: hashInviteToken(token),
        expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
      },
      include: { acceptedBy: { select: { name: true } } },
    });
  }, TX);
  await writeAudit({ userId: viewer.id, action: "contact.invite", targetType: "contactInvitation", targetId: row.id });
  await tellInvitee(viewer, row);
  const link = hidden ? null : appUrl(`/connect/${token}`);
  const mail = input.send && link ? await mailInvitation(viewer, row, link) : null;
  const fresh = mail ? { ...row, ...deliveryOf(mail) } : row;
  return { ok: true, invitation: sentView(fresh), link, mail };
}

const addressOpen = async (viewer: Viewer, email: string) => {
  return (await accountsByEmail(viewer.id, [email])).size > 0;
};

const deliveryOf = (mail: MailOutcome) => ({ delivery: mail === "sent" ? "sent" : mail === "unconfirmed" ? "unconfirmed" : mail === "failed" ? "failed" : "link", sentAt: mail === "sent" ? new Date() : null });

async function mailInvitation(viewer: Viewer, row: ContactInvitation, link: string): Promise<MailOutcome> {
  const mail = await sendCalendarMail(viewer.id, {
    to: row.email,
    subject: `${viewer.name} would like to connect with you on MeetingOS`,
    lines: [
      row.name ? `Hello ${row.name.split(" ")[0]},` : "Hello,",
      "",
      `${viewer.name} would like to connect with you on MeetingOS.`,
      row.message ? `\n${row.message}\n` : "",
      "Open this link to accept or decline:",
      link,
      "",
      `The link works once and expires on ${row.expiresAt.toISOString().slice(0, 10)}. If you don't know ${viewer.name}, ignore this message.`,
    ],
  });
  await prisma.contactInvitation.update({ where: { id: row.id }, data: { ...deliveryOf(mail), sendCount: { increment: mail === "sent" || mail === "unconfirmed" ? 1 : 0 } } });
  return mail;
}

/** Accounts that proved the invited address, or were chosen themselves, see it in the app. */
async function tellInvitee(viewer: Viewer, row: ContactInvitation): Promise<void> {
  const people = row.personId
    ? [{ id: row.personId }]
    : await prisma.user.findMany({ where: { emailVerifiedAt: { not: null }, OR: [{ email: row.email }, { verifiedAddresses: { some: { value: row.email, matchable: true } } }] }, select: { id: true } });
  await notifyPeople("people", people.filter((item) => item.id !== viewer.id).map((item) => ({ userId: item.id, kind: "connection", title: `${viewer.name} would like to connect`, body: row.message || null, href: "/people/invitations", dedupeKey: `connect:${row.id}`, sourceId: row.id })));
}

/** First sign-in: a username, and the invitations that waited for this address. */
export async function welcome(userId: string): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, email: true } });
  await profilesOf([userId]);
  const waiting = await prisma.contactInvitation.findMany({ where: { ...(await addressedTo(user)), ...alive() }, include: { inviter: { select: { name: true } } }, take: 20 });
  await notifyPeople("people", waiting.map((row) => ({ userId, kind: "connection", title: `${row.inviter.name} would like to connect`, body: row.message || null, href: "/people/invitations", dedupeKey: `connect:${row.id}`, sourceId: row.id })));
}

const settle = (invitationId: string) => prisma.notification.updateMany({ where: { sourceId: invitationId, kind: "connection", readAt: null }, data: { readAt: new Date() } });

/** A new link for the same person. The old one stops working. */
export async function resendInvitation(viewer: Viewer, id: string, send: boolean): Promise<Result<InviteOutcome>> {
  const before = await prisma.contactInvitation.findFirst({ where: { id, inviterId: viewer.id } });
  if (!before) return fail("not-found", "Invitation not found.");
  const status = statusOf(before);
  if (status !== "pending" && status !== "expired") return fail("conflict", "This invitation can't be sent again.");
  if (!(await sharedRateLimit(`connect:${viewer.id}`, DAILY_LIMIT, 86_400_000))) return fail("forbidden", `You can send ${DAILY_LIMIT} invitations a day. Try again tomorrow.`);
  const token = randomBytes(32).toString("base64url");
  const row = await prisma.contactInvitation.update({
    where: { id },
    data: { tokenHash: hashInviteToken(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000), delivery: "link" },
    include: { acceptedBy: { select: { name: true } } },
  });
  await writeAudit({ userId: viewer.id, action: "contact.invite.resend", targetType: "contactInvitation", targetId: id });
  const link = row.personId ? null : appUrl(`/connect/${token}`);
  const mail = send && link ? await mailInvitation(viewer, row, link) : null;
  return { ok: true, invitation: sentView(mail ? { ...row, ...deliveryOf(mail) } : row), link, mail };
}

export async function withdrawInvitation(viewer: Viewer, id: string): Promise<Result> {
  const { count } = await prisma.contactInvitation.updateMany({ where: { id, inviterId: viewer.id, confirmedAt: null, revokedAt: null, declinedAt: null }, data: { revokedAt: new Date() } });
  if (count === 0) return fail("not-found", "There is no open invitation to withdraw.");
  // An unanswered notification would lead nowhere.
  await prisma.notification.deleteMany({ where: { sourceId: id, kind: "connection" } });
  await writeAudit({ userId: viewer.id, action: "contact.invite.withdraw", targetType: "contactInvitation", targetId: id });
  return { ok: true };
}

export async function listInvitations(viewer: Viewer & { emailVerifiedAt?: Date | null }): Promise<{ sent: SentInvitation[]; received: ReceivedInvitation[] }> {
  const [sent, received] = await Promise.all([
    prisma.contactInvitation.findMany({ where: { inviterId: viewer.id }, include: { acceptedBy: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.contactInvitation.findMany({ where: { ...(await addressedTo(viewer)), ...alive(), inviterId: { not: viewer.id } }, include: { inviter: { select: { name: true, email: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  return {
    sent: sent.map(sentView),
    received: received.map((row) => ({ id: row.id, from: row.inviter.name, fromEmail: row.inviter.email, message: row.message, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString() })),
  };
}

/** Invitations meant for this account: chosen by account, or by an address it proved. */
async function addressedTo(user: { id: string; email: string }): Promise<Prisma.ContactInvitationWhereInput> {
  const [account, more] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.id }, select: { email: true, emailVerifiedAt: true } }),
    prisma.personIdentity.findMany({ where: { userId: user.id, matchable: true }, select: { value: true } }),
  ]);
  const proven = [...(account?.emailVerifiedAt ? [normalizeEmail(account.email)] : []), ...more.map((item) => item.value)];
  return { OR: [{ personId: user.id }, { personId: null, email: { in: proven } }] };
}

/** What the page behind the link shows before anybody signs in: who asks, nothing about the account behind the address. */
export async function previewConnect(token: string): Promise<Result<{ id: string; from: string; email: string; message: string }>> {
  const row = await prisma.contactInvitation.findUnique({ where: { tokenHash: hashInviteToken(token) }, include: { inviter: { select: { name: true } } } });
  if (!row || row.personId) return fail("not-found", "This invitation link isn't valid.");
  const status = statusOf(row);
  if (status !== "pending") return fail("conflict", status === "accepted" || status === "to-confirm" ? "This invitation was already used." : status === "declined" ? "This invitation was declined." : GONE);
  return { ok: true, id: row.id, from: row.inviter.name, email: row.email, message: row.message };
}

/** By link, or by id from the list of invitations that are addressed to this account. */
export async function answerInvitation(user: Viewer, key: { token: string } | { id: string }, accept: boolean): Promise<Result<{ status: "connected" | "to-confirm" | "declined"; contactId: string | null }>> {
  const mine = await addressedTo(user);
  const row = "token" in key
    ? await prisma.contactInvitation.findFirst({ where: { tokenHash: hashInviteToken(key.token), personId: null }, include: { inviter: { select: { id: true, name: true, email: true } } } })
    : await prisma.contactInvitation.findFirst({ where: { id: key.id, ...mine }, include: { inviter: { select: { id: true, name: true, email: true } } } });
  if (!row) return fail("not-found", "This invitation isn't valid.");
  if (row.inviterId === user.id) return fail("invalid", "This is your own invitation.");
  const [account, addressed] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.id }, select: { emailVerifiedAt: true } }),
    prisma.contactInvitation.count({ where: { id: row.id, ...mine } }),
  ]);
  if (!account?.emailVerifiedAt) return fail("forbidden", "Confirm your email address first.");
  const now = new Date();
  if (!accept) {
    // Only the person it was meant for ends it; a stranger with the link just closes the page.
    if (addressed === 0) return fail("forbidden", "This invitation was sent to a different address. You can ignore it.");
    const { count } = await prisma.contactInvitation.updateMany({ where: { id: row.id, ...alive(now) }, data: { declinedAt: now } });
    if (count === 0) return fail("conflict", GONE);
    await settle(row.id);
    await writeAudit({ userId: user.id, action: "contact.invite.decline", targetType: "contactInvitation", targetId: row.id });
    return { ok: true, status: "declined", contactId: null };
  }
  const already = await prisma.contactInvitation.count({ where: between(user.id, row.inviterId) });
  if (already > 0) return fail("conflict", `You and ${row.inviter.name} are already connected.`);
  const direct = addressed > 0;
  const { count } = await prisma.contactInvitation.updateMany({
    where: { id: row.id, ...alive(now) },
    data: { acceptedAt: now, acceptedById: user.id, acceptedEmail: normalizeEmail(user.email), ...(direct ? { confirmedAt: now } : {}) },
  });
  if (count === 0) return fail("conflict", "This invitation was already used, has expired, or was withdrawn.");
  await settle(row.id);
  await writeAudit({ userId: user.id, action: "contact.invite.accept", targetType: "contactInvitation", targetId: row.id, metadata: { confirmed: direct } });
  const contactId = direct ? await connect(row.id) : null;
  const theirs = direct ? await prisma.contactLink.findFirst({ where: { ownerId: row.inviterId, personId: user.id, status: "linked" }, select: { contactId: true } }) : null;
  await notifyPeople("people", [{
      userId: row.inviterId, kind: "connection", dedupeKey: `connected:${row.id}`, sourceId: row.id,
      title: direct ? `${user.name} accepted your invitation` : `${user.name} answered your invitation from another address`,
      body: direct ? null : `Check that ${user.email} is the person you meant.`,
      href: theirs ? `/people/${theirs.contactId}` : "/people/invitations",
  }]);
  return { ok: true, status: direct ? "connected" : "to-confirm", contactId };
}

/** The inviter says whether the person who came with another address is the one they meant. */
export async function confirmInvitation(viewer: Viewer, id: string, yes: boolean): Promise<Result<{ contactId: string | null }>> {
  const now = new Date();
  const { count } = await prisma.contactInvitation.updateMany({
    where: { id, inviterId: viewer.id, acceptedAt: { not: null }, acceptedById: { not: null }, confirmedAt: null, revokedAt: null },
    data: yes ? { confirmedAt: now } : { revokedAt: now },
  });
  if (count === 0) return fail("not-found", "There is nothing to confirm.");
  await settle(id);
  await writeAudit({ userId: viewer.id, action: yes ? "contact.invite.confirm" : "contact.invite.refuse", targetType: "contactInvitation", targetId: id });
  if (!yes) return { ok: true, contactId: null };
  await connect(id);
  const row = await prisma.contactInvitation.findUniqueOrThrow({ where: { id }, select: { acceptedById: true, contactId: true } });
  await notifyPeople("people", [{ userId: row.acceptedById!, kind: "connection", title: `You and ${viewer.name} are connected`, href: "/people/invitations", dedupeKey: `confirmed:${id}`, sourceId: id }]);
  return { ok: true, contactId: row.contactId };
}

/** Each side gets the other as a contact, linked to the account. Returns the accepter's contact. */
async function connect(invitationId: string): Promise<string | null> {
  const row = await prisma.contactInvitation.findUniqueOrThrow({
    where: { id: invitationId },
    include: { inviter: { select: { id: true, name: true, email: true } }, acceptedBy: { select: { id: true, name: true, email: true } } },
  });
  if (!row.acceptedBy) return null;
  await profilesOf([row.inviterId, row.acceptedBy.id]);
  const contactId = await linkedContact(row.inviterId, row.acceptedBy, row.contactId, row.personId ? null : row.email);
  if (contactId && contactId !== row.contactId) await prisma.contactInvitation.update({ where: { id: row.id }, data: { contactId } });
  return linkedContact(row.acceptedBy.id, row.inviter, null, null);
}

/** The owner's contact for this account: the linked one, the one invited, the one with the address, or a new one. */
async function linkedContact(ownerId: string, person: { id: string; name: string; email: string }, invitedId: string | null, invitedEmail: string | null): Promise<string | null> {
  const linked = await prisma.contactLink.findFirst({ where: { ownerId, personId: person.id, status: "linked" }, select: { contactId: true } });
  if (linked) return linked.contactId;
  const email = normalizeEmail(person.email);
  const owners = await ownersOfEmails(ownerId, [email, ...(invitedEmail ? [invitedEmail] : [])]);
  const invited = invitedId ? await prisma.contact.findFirst({ where: { id: invitedId, userId: ownerId }, select: { id: true, mergedIntoId: true } }) : null;
  const known = (invited ? (invited.mergedIntoId ?? invited.id) : null) ?? owners.get(email)?.id ?? (invitedEmail ? owners.get(invitedEmail)?.id : undefined) ?? null;
  try {
    return await prisma.$transaction(async (tx) => {
      const id = known ?? (await tx.contact.create({
        data: { userId: ownerId, name: person.name, emailAddress: email, source: "invitation", identities: { create: { userId: ownerId, kind: "email", value: email, source: "invitation", isPrimary: true } } },
        select: { id: true },
      })).id;
      if (known) {
        // Being connected is a reason to have them at hand again.
        await tx.contact.updateMany({ where: { id, archivedAt: { not: null }, mergedIntoId: null }, data: { archivedAt: null } });
        // The address they came with is theirs, unless another contact has it.
        if (!owners.has(email)) await tx.contactIdentity.createMany({ skipDuplicates: true, data: [{ userId: ownerId, contactId: id, kind: "email", value: email, source: "invitation" }] });
      }
      // The contact already stands for somebody else: that stays, and the connection counts all the same.
      const busy = await tx.contactLink.count({ where: { contactId: id, status: "linked" } });
      if (busy === 0) {
        await tx.contactLink.upsert({
          where: { contactId_personId: { contactId: id, personId: person.id } },
          create: { ownerId, contactId: id, personId: person.id, basis: "invitation" },
          update: { status: "linked", basis: "invitation" },
        });
      }
      return id;
    }, TX);
  } catch (error) {
    // The same contact was made a moment ago by a sync or another tab.
    if (!isUniqueViolation(error)) throw error;
    return (await ownersOfEmails(ownerId, [email])).get(email)?.id ?? null;
  }
}

/** Either side ends it. Each keeps their contact; what only connections may see closes. */
export async function disconnect(viewer: Viewer, personId: string): Promise<Result> {
  const { count } = await prisma.contactInvitation.updateMany({ where: between(viewer.id, personId), data: { endedAt: new Date() } });
  if (count === 0) return fail("not-found", "You are not connected.");
  await writeAudit({ userId: viewer.id, action: "contact.disconnect", targetType: "user", targetId: personId });
  return { ok: true };
}
