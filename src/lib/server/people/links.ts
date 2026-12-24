import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { emailsOf } from "./access";
import { isUniqueViolation, TX } from "./contacts";
import { ownersOfEmails } from "./identities";
import { fail, normalizeEmail, type Result } from "./model";
import { accountsByEmail, emailReadable, knownAccounts, type Known } from "./visibility";

/**
 * "This contact of mine is that account." Made on its own only when a proven
 * address says so; a similar name is a question for the owner, never an
 * answer. A link shows the owner nothing they may not see anyway, and ends
 * in effect when they stop knowing the account.
 */

type LinkedAccount = { userId: string } & Known;

interface ContactAddresses {
  id: string;
  emailAddress: string;
  identities: { kind: string; value: string }[];
}

/** The account behind a contact, remembered from now on. */
export async function accountOfContact(viewerId: string, contact: ContactAddresses): Promise<LinkedAccount | null> {
  const links = await prisma.contactLink.findMany({ where: { contactId: contact.id, ownerId: viewerId }, select: { personId: true, status: true } });
  const linked = links.find((link) => link.status === "linked");
  if (linked) {
    const known = (await knownAccounts(viewerId, [linked.personId])).get(linked.personId);
    return known ? { userId: linked.personId, ...known } : null;
  }
  const declined = new Set(links.map((link) => link.personId));
  const matches = new Map([...(await accountsByEmail(viewerId, emailsOf(contact))).values()].filter((match) => !declined.has(match.userId)).map((match) => [match.userId, match]));
  // Two accounts for one contact: the owner has to say which.
  if (matches.size !== 1) return null;
  const match = [...matches.values()][0]!;
  if (match.userId !== viewerId) await remember(viewerId, contact.id, match.userId);
  return match;
}

async function remember(ownerId: string, contactId: string, personId: string): Promise<void> {
  // Another contact of the owner may stand for this account already: see the duplicates.
  await prisma.contactLink.create({ data: { ownerId, contactId, personId, basis: "address" } }).catch((error) => {
    if (!isUniqueViolation(error)) throw error;
  });
}

/** The viewer's own contact for an account they know. */
export async function contactOfAccount(viewerId: string, person: { id: string; email: string }, known: Known, emailAudience: string | undefined): Promise<string | null> {
  const [links, owners] = await Promise.all([
    prisma.contactLink.findMany({ where: { ownerId: viewerId, personId: person.id }, select: { contactId: true, status: true } }),
    // Saying "you have this address" would tell what the account keeps to itself.
    emailReadable(known, emailAudience) ? ownersOfEmails(viewerId, [person.email]) : null,
  ]);
  const link = links.find((item) => item.status === "linked");
  if (link) return link.contactId;
  const owner = owners?.get(normalizeEmail(person.email));
  if (!owner || links.some((item) => item.contactId === owner.id && item.status === "declined")) return null;
  if (person.id !== viewerId) await remember(viewerId, owner.id, person.id);
  return owner.id;
}

/** Links every contact whose proven address answers the question, in one go. */
export async function linkByAddress(userId: string): Promise<number> {
  const contacts = await prisma.contact.findMany({
    where: { userId, mergedIntoId: null, links: { none: { status: "linked" } } },
    select: { id: true, emailAddress: true, identities: { where: { kind: "email" }, select: { kind: true, value: true } }, links: { select: { personId: true } } },
    orderBy: { createdAt: "asc" },
    take: 5000,
  });
  const found = await accountsByEmail(userId, contacts.flatMap(emailsOf));
  if (found.size === 0) return 0;
  let made = 0;
  for (const contact of contacts) {
    const people = new Set(emailsOf(contact).flatMap((email) => found.get(email)?.userId ?? []).filter((id) => id !== userId && !contact.links.some((link) => link.personId === id)));
    if (people.size !== 1) continue;
    await remember(userId, contact.id, [...people][0]!);
    made += 1;
  }
  return made;
}

/** The owner's own answer: it is this account, or it is not. */
export async function setLink(userId: string, contactId: string, personId: string, linked: boolean): Promise<Result> {
  const [contact, known] = await Promise.all([
    prisma.contact.findFirst({ where: { id: contactId, userId, mergedIntoId: null }, select: { id: true, name: true } }),
    knownAccounts(userId, [personId]),
  ]);
  if (!contact || personId === userId || !known.has(personId)) return fail("not-found", "Person not found.");
  if (linked) {
    const other = await prisma.contactLink.findFirst({ where: { ownerId: userId, personId, status: "linked", contactId: { not: contactId } }, select: { contact: { select: { id: true, name: true } } } });
    if (other) return fail("conflict", `${other.contact.name} is already linked to this account. Merge the two instead.`, other.contact.id);
  }
  await prisma.$transaction(async (tx) => {
    if (linked) await tx.contactLink.deleteMany({ where: { contactId, status: "linked", personId: { not: personId } } });
    const data = { status: linked ? "linked" : "declined", basis: "user" };
    await tx.contactLink.upsert({ where: { contactId_personId: { contactId, personId } }, create: { ownerId: userId, contactId, personId, ...data }, update: data });
  }, TX);
  await writeAudit({ userId, action: linked ? "contact.link" : "contact.unlink", targetType: "contact", targetId: contactId });
  return { ok: true };
}
