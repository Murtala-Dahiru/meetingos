import type { Prisma } from "@prisma/client";
import { cleanHandle } from "@/lib/people/identity";
import { photosOf } from "@/lib/server/communicate/photos";
import { prisma } from "@/lib/server/db";
import { emailsOf, type Viewer } from "./access";
import { searchWhere } from "./directory";
import { comparableName } from "./duplicates";
import { isValidEmail, literal, normalizeEmail } from "./model";
import { profilesOf } from "./profiles";
import { listSharedContacts } from "./shares";
import { accountsByEmail, closeTo } from "./visibility";

/**
 * One search for people, used by the People page, the command menu and guest
 * pickers. It looks through the viewer's own contacts, the people they work
 * or talk with, and contacts shared with them. Anybody else turns up only
 * for their exact username or address, and only if they allowed it.
 */

export type HitKind = "contact" | "colleague" | "connection" | "guest" | "shared" | "found";

export interface PersonHit {
  ref: string;
  kind: HitKind;
  name: string;
  handle: string | null;
  email: string | null;
  title: string | null;
  organization: string | null;
  avatarToken: string;
  photo: string | null;
  userId: string | null;
  /** The viewer has them as a contact, whatever else they are. */
  isContact: boolean;
}

/** Accounts of people one works or talks with, by any words of name, username, role, team or organization. */
function accountsWhere(viewerId: string, q: string): Prisma.UserWhereInput {
  const ours = { memberships: { some: { userId: viewerId } } };
  return {
    AND: [
      closeTo(viewerId),
      { id: { not: viewerId } },
      ...q.replace(/^@/, "").split(/\s+/).filter(Boolean).slice(0, 6).map((word): Prisma.UserWhereInput => {
        const match = { contains: literal(word), mode: "insensitive" as const };
        return {
          OR: [
            { name: match },
            { personProfile: { handle: match } },
            { memberships: { some: { organization: { ...ours, personal: false }, OR: [{ title: match }, { organization: { name: match } }] } } },
            { teamSeats: { some: { team: { name: match, organization: ours } } } },
            // Only where the address is open to the viewer: a match would give it away.
            {
              email: match,
              OR: [
                { memberships: { some: { organization: ours } } },
                { chatGuestAccess: { some: { revokedAt: null, organization: ours } } },
                { contactInvitationsSent: { some: { acceptedById: viewerId, confirmedAt: { not: null }, endedAt: null } } },
                { contactInvitationsAccepted: { some: { inviterId: viewerId, confirmedAt: { not: null }, endedAt: null } } },
              ],
            },
          ],
        };
      }),
    ],
  };
}

const accountSelect = (viewerId: string) =>
  ({
    id: true,
    name: true,
    email: true,
    memberships: { where: { organization: { personal: false, memberships: { some: { userId: viewerId } } } }, select: { title: true, organization: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
    chatGuestAccess: { where: { revokedAt: null, organization: { memberships: { some: { userId: viewerId } } } }, select: { company: true } },
    contactInvitationsSent: { where: { acceptedById: viewerId, confirmedAt: { not: null }, endedAt: null }, select: { id: true }, take: 1 },
    contactInvitationsAccepted: { where: { inviterId: viewerId, confirmedAt: { not: null }, endedAt: null }, select: { id: true }, take: 1 },
  }) satisfies Prisma.UserSelect;
type AccountRow = Prisma.UserGetPayload<{ select: ReturnType<typeof accountSelect> }>;

const kindOf = (row: AccountRow): HitKind =>
  row.memberships.length > 0 ? "colleague" : row.contactInvitationsSent.length + row.contactInvitationsAccepted.length > 0 ? "connection" : "guest";

export async function searchPeople(viewer: Viewer, raw: string, options: { take?: number } = {}): Promise<PersonHit[]> {
  const q = raw.trim().slice(0, 120);
  const take = Math.min(Math.max(options.take ?? 8, 1), 40);
  if (!q) return [];
  const byHandle = q.startsWith("@") ? cleanHandle(q) : null;
  const [contacts, accounts, shared, exactHandle, exactEmail] = await Promise.all([
    prisma.contact.findMany({
      where: { userId: viewer.id, mergedIntoId: null, archivedAt: null, AND: searchWhere(q.replace(/^@/, "")) },
      orderBy: [{ isStarred: "desc" }, { lastInteractionAt: { sort: "desc", nulls: "last" } }, { name: "asc" }],
      select: { id: true, name: true, emailAddress: true, title: true, organization: true, avatarToken: true, identities: { where: { kind: "email" }, select: { kind: true, value: true } }, links: { where: { status: "linked" }, select: { personId: true } } },
      take,
    }),
    prisma.user.findMany({ where: accountsWhere(viewer.id, q), select: accountSelect(viewer.id), orderBy: { name: "asc" }, take }),
    listSharedContacts(viewer.id, { q }),
    byHandle ? prisma.personProfile.findFirst({ where: { handle: byHandle, discoverable: true, userId: { not: viewer.id } }, select: { userId: true } }) : null,
    isValidEmail(q) ? accountsByEmail(viewer.id, [q]) : null,
  ]);

  // Found by the exact name or address, and not already in the list.
  const listed = new Set(accounts.map((row) => row.id));
  const extra = [...new Set([exactHandle?.userId, ...[...(exactEmail?.values() ?? [])].map((match) => match.userId)])].filter((id): id is string => Boolean(id) && id !== viewer.id && !listed.has(id!));
  const others = extra.length ? await prisma.user.findMany({ where: { id: { in: extra } }, select: accountSelect(viewer.id) }) : [];
  // A contact's account may match the words even when the search for accounts was cut short.
  const linked = contacts.flatMap((contact) => contact.links.map((link) => link.personId));
  const close = linked.length ? new Set((await prisma.user.findMany({ where: { AND: [{ id: { in: linked } }, closeTo(viewer.id)] }, select: { id: true } })).map((row) => row.id)) : new Set<string>();
  const ids = [...listed, ...extra, ...close];
  const [profiles, photos, links] = await Promise.all([
    profilesOf(ids),
    photosOf([...listed, ...close]),
    prisma.contactLink.findMany({ where: { ownerId: viewer.id, status: "linked", personId: { in: ids } }, select: { personId: true, contactId: true } }),
  ]);
  const contactOf = new Map(links.map((link) => [link.personId, link.contactId]));

  const hits: PersonHit[] = [];
  const people = new Set<string>();
  const addresses = new Set<string>();
  for (const contact of contacts) {
    const account = contact.links.map((link) => link.personId).find((id) => close.has(id)) ?? null;
    if (account) people.add(account);
    for (const email of emailsOf(contact)) addresses.add(email);
    hits.push({
      ref: contact.id, kind: "contact", name: contact.name, handle: account ? (profiles.get(account)?.handle ?? null) : null, email: contact.emailAddress,
      title: contact.title || null, organization: contact.organization || null, avatarToken: contact.avatarToken, photo: account ? (photos.get(account) ?? null) : null, userId: account, isContact: true,
    });
  }
  for (const row of [...accounts, ...others]) {
    const found = extra.includes(row.id);
    const readable = !found;
    if (people.has(row.id) || (readable && addresses.has(normalizeEmail(row.email)))) continue;
    people.add(row.id);
    if (readable) addresses.add(normalizeEmail(row.email));
    const contactId = contactOf.get(row.id);
    const kind = found ? "found" : kindOf(row);
    // Somebody only met in a conversation keeps their address to themselves.
    const open = kind === "colleague" || kind === "connection" || row.chatGuestAccess.length > 0;
    hits.push({
      ref: contactId ?? `@${profiles.get(row.id)!.handle}`, kind, name: row.name, handle: profiles.get(row.id)!.handle, email: open && !found ? row.email : null,
      title: row.memberships.find((seat) => seat.title)?.title ?? null, organization: row.memberships[0]?.organization.name ?? (row.chatGuestAccess[0]?.company || null),
      avatarToken: "brand", photo: photos.get(row.id) ?? null, userId: found ? null : row.id, isContact: Boolean(contactId),
    });
  }
  for (const row of shared.contacts) {
    const email = normalizeEmail(row.emailAddress);
    if (row.mine || addresses.has(email)) continue;
    addresses.add(email);
    hits.push({ ref: row.ref, kind: "shared", name: row.name, handle: null, email: row.emailAddress, title: row.title, organization: row.organization, avatarToken: row.avatarToken, photo: null, userId: null, isContact: false });
  }
  return rank(hits, q).slice(0, take);
}

/** An exact username or address first, then names that start with the words. */
export function rank(hits: PersonHit[], q: string): PersonHit[] {
  const term = q.toLowerCase().replace(/^@/, "");
  const score = (hit: PersonHit) =>
    hit.handle === term || hit.email?.toLowerCase() === term ? 0 : hit.name.toLowerCase().startsWith(term) ? 1 : hit.name.toLowerCase().split(/\s+/).some((part) => part.startsWith(term)) || hit.handle?.startsWith(term) ? 2 : 3;
  return hits.map((hit, index) => ({ hit, index, at: score(hit) })).sort((a, b) => a.at - b.at || a.index - b.index).map((item) => item.hit);
}

/* ─── Possible matches ──────────────────────────────────────────────────── */

export interface AccountMatch {
  contact: { id: string; name: string; emailAddress: string; avatarToken: string; organization: string | null };
  account: { ref: string; userId: string; name: string; handle: string; title: string | null; organization: string | null; photo: string | null };
}

/**
 * Contacts who may be somebody the viewer knows on MeetingOS: the same full
 * name, but no proven address in common. Only a question; the viewer answers.
 */
export async function possibleAccounts(viewer: Viewer): Promise<AccountMatch[]> {
  const [contacts, accounts, links] = await Promise.all([
    prisma.contact.findMany({
      where: { userId: viewer.id, archivedAt: null, mergedIntoId: null, links: { none: { status: "linked" } } },
      select: { id: true, name: true, emailAddress: true, avatarToken: true, organization: true, links: { select: { personId: true } } },
      take: 5000,
    }),
    prisma.user.findMany({ where: { AND: [closeTo(viewer.id), { id: { not: viewer.id } }] }, select: accountSelect(viewer.id), take: 2000 }),
    prisma.contactLink.findMany({ where: { ownerId: viewer.id, status: "linked" }, select: { personId: true } }),
  ]);
  const taken = new Set(links.map((link) => link.personId));
  const byName = new Map<string, AccountRow[]>();
  for (const row of accounts) {
    const key = comparableName(row.name);
    if (key && !taken.has(row.id)) byName.set(key, [...(byName.get(key) ?? []), row]);
  }
  const pairs = contacts
    .flatMap((contact) => (byName.get(comparableName(contact.name) ?? "") ?? []).filter((row) => !contact.links.some((link) => link.personId === row.id)).map((row) => ({ contact, row })))
    .slice(0, 50);
  const ids = pairs.map(({ row }) => row.id);
  const [profiles, photos] = await Promise.all([profilesOf(ids), photosOf(ids)]);
  return pairs.map(({ contact: { links: _links, ...contact }, row }) => ({
    contact,
    account: {
      ref: `@${profiles.get(row.id)!.handle}`, userId: row.id, name: row.name, handle: profiles.get(row.id)!.handle, photo: photos.get(row.id) ?? null,
      title: row.memberships.find((seat) => seat.title)?.title ?? null, organization: row.memberships[0]?.organization.name ?? null,
    },
  }));
}
