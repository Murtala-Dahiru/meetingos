import type { PersonProfile, Prisma } from "@prisma/client";
import { mayRead, parseRef, type Audience, type PersonCard, type SharedOrg } from "@/lib/people/identity";
import { prisma } from "@/lib/server/db";
import { photosOf } from "@/lib/server/communicate/photos";
import { emailsOf, loadSubject, type Subject, type Viewer } from "./access";
import { ownersOfEmails } from "./identities";
import { accountOfContact, contactOfAccount } from "./links";
import { isValidEmail, normalizeEmail } from "./model";
import { profilesOf } from "./profiles";
import { accountsByEmail, emailReadable, knownAccounts, type Known } from "./visibility";

/**
 * One answer to "who is this?" for every screen. A person is found by
 * username, account, contact or address, and what comes back depends only on
 * how the viewer knows them, never on the screen that asks.
 *
 * What is not visible is not found: an account the viewer doesn't know, a
 * username nobody has and somebody else's contact all look the same.
 */

/** The account and what the viewer shares with it. Side by side: a card has to open at once. */
async function accountRow(viewerId: string, userId: string) {
  const shared = { memberships: { some: { userId: viewerId } } };
  const [user, memberships, teamSeats, chatGuestAccess] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, emailVerifiedAt: true } }),
    prisma.membership.findMany({ where: { userId, organization: { personal: false, ...shared } }, orderBy: { createdAt: "asc" }, select: { title: true, organization: { select: { id: true, name: true } } } }),
    prisma.organizationTeamMember.findMany({ where: { userId, team: { organization: shared } }, select: { team: { select: { name: true, organizationId: true } } } }),
    prisma.chatGuest.findMany({ where: { userId, revokedAt: null, organization: shared }, select: { organizationId: true, company: true } }),
  ]);
  return user && { ...user, memberships, teamSeats, chatGuestAccess };
}
type AccountRow = NonNullable<Awaited<ReturnType<typeof accountRow>>>;

interface Account {
  user: AccountRow;
  profile: PersonProfile;
  known: Known;
}

type ContactRow = Subject["contact"];

export interface Resolved {
  /** The canonical name of this person for this viewer: goes into links. */
  ref: string;
  account: Account | null;
  /** The viewer's own contact. */
  own: ContactRow | null;
  /** A colleague's contact, shared with an organization the viewer is in. */
  shared: { contact: ContactRow; by: { name: string; organization: string }[] } | null;
  /** The address that was asked for, when nobody known has it. */
  email: string | null;
}

async function loadAccount(viewer: Viewer, userId: string, known?: Known): Promise<Account | null> {
  const [ways, user, profiles] = await Promise.all([known ? null : knownAccounts(viewer.id, [userId]), accountRow(viewer.id, userId), profilesOf([userId])]);
  const how = known ?? ways?.get(userId);
  if (!user || !how) return null;
  return { user, known: how, profile: profiles.get(userId)! };
}

const fullContact = {
  identities: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
  affiliations: { include: { organization: { select: { id: true, name: true } } }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
} satisfies Prisma.ContactInclude;

async function loadShared(viewer: Viewer, where: Prisma.ContactWhereInput): Promise<Resolved["shared"]> {
  const visible = { organization: { memberships: { some: { userId: viewer.id } }, NOT: { policy: { contactSharing: false } } } };
  const contact = await prisma.contact.findFirst({
    where: { AND: [where, { userId: { not: viewer.id }, archivedAt: null, mergedIntoId: null, shares: { some: visible } }] },
    include: { ...fullContact, shares: { where: visible, select: { sharedBy: { select: { name: true } }, organization: { select: { name: true } } } } },
    orderBy: { updatedAt: "desc" },
  });
  if (!contact) return null;
  const { shares, ...row } = contact;
  return { contact: row, by: shares.map((share) => ({ name: share.sharedBy.name, organization: share.organization.name })) };
}

const withAddress = (email: string): Prisma.ContactWhereInput => ({ OR: [{ emailAddress: email }, { identities: { some: { kind: "email", value: email } } }] });

export async function resolvePerson(viewer: Viewer, raw: string): Promise<Resolved | null> {
  const ref = parseRef(raw);
  if (!ref) return null;
  const nothing = { account: null, own: null, shared: null, email: null };

  const ofContact = async (contactId: string): Promise<Resolved | null> => {
    const own = (await loadSubject(viewer.id, contactId))?.contact;
    if (!own) return null;
    if (own.mergedIntoId) return ofContact(own.mergedIntoId);
    const match = await accountOfContact(viewer.id, own);
    return { ...nothing, ref: own.id, own, account: match && (await loadAccount(viewer, match.userId, match)) };
  };
  const ofAccount = async (userId: string, known?: Known): Promise<Resolved | null> => {
    const account = await loadAccount(viewer, userId, known);
    if (!account) return null;
    const contactId = await contactOfAccount(viewer.id, account.user, account.known, account.profile.emailAudience);
    const own = contactId ? ((await loadSubject(viewer.id, contactId))?.contact ?? null) : null;
    return { ...nothing, ref: own && !own.mergedIntoId ? own.id : `@${account.profile.handle}`, account, own: own?.mergedIntoId ? null : own };
  };

  switch (ref.kind) {
    case "contact":
      return ofContact(ref.contactId);
    case "account":
      return ofAccount(ref.userId);
    case "handle": {
      const row = await prisma.personProfile.findUnique({ where: { handle: ref.handle }, select: { userId: true, discoverable: true } });
      if (!row) return null;
      const known = (await knownAccounts(viewer.id, [row.userId])).get(row.userId) ?? (row.discoverable ? { relation: "found" as const, ourGuest: false } : null);
      return known && ofAccount(row.userId, known);
    }
    case "shared": {
      const shared = await loadShared(viewer, { id: ref.contactId });
      if (!shared) return null;
      // One's own record of the same person comes first.
      const owner = (await ownersOfEmails(viewer.id, [shared.contact.emailAddress])).get(normalizeEmail(shared.contact.emailAddress));
      return owner ? ofContact(owner.id) : { ...nothing, ref: `s_${shared.contact.id}`, shared };
    }
    case "email": {
      if (!isValidEmail(ref.email)) return null;
      const [owners, accounts] = await Promise.all([ownersOfEmails(viewer.id, [ref.email]), accountsByEmail(viewer.id, [ref.email])]);
      const owner = owners.get(ref.email);
      if (owner) return ofContact(owner.id);
      const account = accounts.get(ref.email);
      if (account) return ofAccount(account.userId, account);
      const shared = await loadShared(viewer, withAddress(ref.email));
      return shared ? { ...nothing, ref: `s_${shared.contact.id}`, shared } : { ...nothing, ref: ref.email, email: ref.email };
    }
  }
}

/* ─── The card ──────────────────────────────────────────────────────────── */

export async function personCard(viewer: Viewer, raw: string, nameHint = ""): Promise<PersonCard | null> {
  const person = await resolvePerson(viewer, raw);
  return person && cardOf(viewer, person, nameHint);
}

export async function cardOf(viewer: Viewer, person: Resolved, nameHint = ""): Promise<PersonCard> {
  const { account, own, shared } = person;
  const record = own ?? shared?.contact ?? null;
  const relation = account?.known.relation ?? null;
  const isSelf = relation === "self";
  const reads = (audience: string) => relation !== null && mayRead(audience as Audience, relation);
  const about = account && reads(account.profile.aboutAudience) ? account.profile : null;
  const accountEmail = account && emailReadable(account.known, account.profile.emailAudience) ? account.user.email : null;
  const email = accountEmail ?? record?.emailAddress ?? person.email;
  const addresses = [...new Set([...(record ? emailsOf(record) : []), ...(email ? [normalizeEmail(email)] : [])])];
  const userId = account?.user.id ?? null;

  const [photos, mine, invitation, direct] = await Promise.all([
    // A picture is for those who may see presence; the picture's address checks it again.
    userId && relation !== "met" && relation !== "found" ? photosOf([userId]) : new Map<string, string>(),
    prisma.membership.findMany({ where: { userId: viewer.id, role: { in: ["owner", "admin"] }, organization: { personal: false } }, select: { organization: { select: { id: true, name: true } } } }),
    addresses.length || userId
      ? prisma.contactInvitation.findFirst({
          where: { inviterId: viewer.id, revokedAt: null, declinedAt: null, endedAt: null, confirmedAt: null, OR: [{ acceptedAt: null, expiresAt: { gt: new Date() }, personId: null, email: { in: addresses } }, ...(userId ? [{ acceptedAt: null, expiresAt: { gt: new Date() }, personId: userId }, { acceptedById: userId }] : [])] },
          select: { id: true },
        })
      : null,
    // A guest can only answer in conversations somebody opened with them.
    userId && !isSelf ? prisma.chatConversation.findFirst({ where: { directKey: [viewer.id, userId].sort().join(":"), members: { some: { userId: viewer.id } } }, select: { organizationId: true } }) : null,
  ]);

  const teams = account?.user.teamSeats ?? [];
  const sharedOrgs: SharedOrg[] = (account?.user.memberships ?? []).map((seat) => ({
    id: seat.organization.id,
    name: seat.organization.name,
    title: seat.title || null,
    teams: teams.filter((item) => item.team.organizationId === seat.organization.id).map((item) => item.team.name),
  }));
  const chatIn = sharedOrgs[0]?.id ?? account?.user.chatGuestAccess[0]?.organizationId ?? direct?.organizationId ?? null;
  const memberOf = new Set(sharedOrgs.map((item) => item.id));
  const name = account?.user.name ?? record?.name ?? (nameHint.trim() || email || "Unknown person");
  const contact = own ? { id: own.id, name: own.name, starred: own.isStarred, archived: own.archivedAt !== null } : null;

  return {
    ref: person.ref,
    kind: account ? "account" : own ? "contact" : shared ? "shared" : "unknown",
    name,
    preferredName: about?.preferredName && about.preferredName !== name.split(" ")[0] ? about.preferredName : null,
    handle: account?.profile.handle ?? null,
    verified: account?.user.emailVerifiedAt != null,
    isSelf,
    relation,
    userId: relation === "met" || relation === "found" ? null : userId,
    photo: userId ? (photos.get(userId) ?? null) : null,
    avatarToken: record?.avatarToken ?? "brand",
    title: sharedOrgs.find((item) => item.title)?.title ?? about?.title ?? record?.title ?? null,
    organization: about?.organizationName ?? sharedOrgs[0]?.name ?? (account?.user.chatGuestAccess[0]?.company || record?.organization) ?? null,
    headline: about?.headline ?? null,
    bio: about?.bio ?? null,
    location: about?.location ?? record?.location ?? null,
    website: about?.website ?? record?.website ?? null,
    phone: (account && reads(account.profile.phoneAudience) ? account.profile.phone : null) ?? record?.phone ?? null,
    email,
    sharedOrgs,
    contact,
    sharedBy: shared?.by ?? [],
    invited: invitation !== null,
    can: {
      chat: !isSelf && chatIn ? { organizationId: chatIn } : null,
      email: isSelf ? null : email,
      meet: !isSelf && (email !== null || chatIn !== null),
      schedule: !isSelf && email !== null,
      addContact: !isSelf && email !== null && (!contact || contact.archived),
      removeContact: contact !== null && !contact.archived,
      connect: !isSelf && relation !== "connection" && invitation === null && (email !== null || account !== null),
      inviteTo: isSelf || !email ? [] : mine.map((item) => item.organization).filter((item) => !memberOf.has(item.id)),
      open: person.email === null,
    },
  };
}

/** Names for links to these accounts, only for those the viewer knows. The accounts' ids stay on the server. */
export async function personRefs(viewerId: string, userIds: (string | null)[]): Promise<Map<string, string>> {
  const known = await knownAccounts(viewerId, userIds.filter((id): id is string => id !== null));
  return new Map([...(await profilesOf([...known.keys()])).values()].map((profile) => [profile.userId, `@${profile.handle}`]));
}

/* ─── Anybody as the subject of a profile ───────────────────────────────── */

export interface LoadedPerson extends Subject {
  person: Resolved;
}

/**
 * The same sections work for everybody: they read the viewer's own mail,
 * meetings and promises by address. For somebody who is not the viewer's
 * contact, a stand-in carries the name; it has no notes, tags or follow-ups,
 * because no record of the viewer's exists. An address the viewer may not
 * know is not used either: the results would give it away.
 */
export async function loadPerson(viewer: Viewer, raw: string): Promise<LoadedPerson | null> {
  const person = await resolvePerson(viewer, raw);
  if (!person || person.email) return null;
  const { account, own, shared } = person;
  const accountEmail = account && emailReadable(account.known, account.profile.emailAudience) ? normalizeEmail(account.user.email) : null;
  const accountId = account?.user.id ?? null;
  if (own) return { person, accountId, contact: own, emails: [...new Set([...emailsOf(own), ...(accountEmail ? [accountEmail] : [])])] };
  if (shared) return { person, accountId, contact: { ...shared.contact, id: person.ref, fieldSourcesJson: "{}" }, emails: emailsOf(shared.contact) };
  return { person, accountId, contact: standIn(person.ref, account!, accountEmail ?? ""), emails: accountEmail ? [accountEmail] : [] };
}

function standIn(ref: string, account: Account, email: string): ContactRow {
  const now = new Date();
  return {
    id: ref,
    userId: "",
    emailAddress: email,
    name: account.user.name,
    organization: account.user.memberships[0]?.organization.name ?? null,
    title: account.user.memberships[0]?.title ?? null,
    isStarred: false,
    notes: null,
    lastInteractionAt: null,
    phone: null,
    location: null,
    website: null,
    avatarToken: "brand",
    archivedAt: null,
    source: "account",
    mergedIntoId: null,
    fieldSourcesJson: "{}",
    createdAt: now,
    updatedAt: now,
    identities: [],
    affiliations: [],
  };
}

