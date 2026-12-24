import type { Prisma } from "@prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { TX } from "./contacts";
import { accountsByEmail } from "./visibility";
import { fail, labelKey, markFields, normalizePhone, readFieldSources, TRACKED_FIELDS, type Result, type TrackedField } from "./model";

/**
 * Two records of one person. The same address can never belong to two
 * contacts, so what is left are hints: two addresses of one account, the
 * same phone number, or the same full name. A name is only a hint. Nothing merges by itself, the user sees
 * what will happen first, and each merge can be undone.
 */

const cardSelect = {
  id: true,
  name: true,
  emailAddress: true,
  title: true,
  organization: true,
  phone: true,
  location: true,
  avatarToken: true,
  lastInteractionAt: true,
  createdAt: true,
} satisfies Prisma.ContactSelect;
type Row = Prisma.ContactGetPayload<{ select: typeof cardSelect }>;

export interface DuplicatePerson {
  id: string;
  name: string;
  emailAddress: string;
  title: string | null;
  organization: string | null;
  avatarToken: string;
}

export type DuplicateBasis = "account" | "phone" | "name";

export interface DuplicateSuggestion {
  key: string;
  /** Strongest first: one account has both addresses, the same number, the same name. */
  basis: DuplicateBasis;
  reason: string;
  /** The first one has the longer history and is proposed to be kept. */
  a: DuplicatePerson;
  b: DuplicatePerson;
}

export const pairKey = (a: string, b: string): string => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** "Maya Chen (Northwind)" and "maya  chen" are the same name; one word is not enough to compare. */
export function comparableName(name: string): string | null {
  const key = labelKey(name.replace(/\([^)]*\)\s*$/, "")).replace(/[^\p{L}\p{N} ]/gu, "").trim();
  return key.includes(" ") ? key : null;
}

export function pairDuplicates(rows: Row[], phonesOf: Map<string, string[]>, dismissed: Set<string>, accountOf: Map<string, string> = new Map()): { a: Row; b: Row; basis: DuplicateBasis }[] {
  const found = new Map<string, { a: Row; b: Row; basis: DuplicateBasis }>();
  const collect = (basis: DuplicateBasis, keysOf: (row: Row) => string[]) => {
    const groups = new Map<string, Row[]>();
    for (const row of rows) for (const key of new Set(keysOf(row))) groups.set(key, [...(groups.get(key) ?? []), row]);
    for (const group of groups.values()) {
      // A number shared by many is a switchboard, not a person.
      if (group.length < 2 || (basis === "phone" && group.length > 3)) continue;
      const [first, ...others] = [...group].sort((x, y) => (y.lastInteractionAt?.getTime() ?? 0) - (x.lastInteractionAt?.getTime() ?? 0) || x.createdAt.getTime() - y.createdAt.getTime());
      for (const other of others) {
        const key = pairKey(first!.id, other.id);
        if (!dismissed.has(key) && !found.has(key)) found.set(key, { a: first!, b: other, basis });
      }
    }
  };
  collect("account", (row) => [accountOf.get(row.id) ?? ""].filter(Boolean));
  collect("phone", (row) => [normalizePhone(row.phone ?? ""), ...(phonesOf.get(row.id) ?? [])].filter(Boolean));
  collect("name", (row) => [comparableName(row.name)].filter((name) => name !== null));
  return [...found.values()];
}

async function loadPairs(userId: string) {
  const [rows, identities, dismissals, links] = await Promise.all([
    prisma.contact.findMany({ where: { userId, archivedAt: null, mergedIntoId: null }, select: cardSelect }),
    prisma.contactIdentity.findMany({ where: { userId, kind: { in: ["phone", "email"] } }, select: { contactId: true, kind: true, value: true } }),
    prisma.contactDuplicateDismissal.findMany({ where: { userId }, select: { contactAId: true, contactBId: true } }),
    prisma.contactLink.findMany({ where: { ownerId: userId }, select: { contactId: true, personId: true, status: true } }),
  ]);
  const phonesOf = new Map<string, string[]>();
  const emailsOfContact = new Map(rows.map((row) => [row.id, [row.emailAddress.toLowerCase()]]));
  for (const row of identities) {
    if (row.kind === "phone") phonesOf.set(row.contactId, [...(phonesOf.get(row.contactId) ?? []), row.value]);
    else emailsOfContact.get(row.contactId)?.push(row.value);
  }
  const accounts = await accountsByEmail(userId, [...emailsOfContact.values()].flat());
  const declined = new Set(links.filter((link) => link.status === "declined").map((link) => `${link.contactId}:${link.personId}`));
  const accountOf = new Map<string, string>();
  for (const [contactId, emails] of emailsOfContact) {
    const match = emails.map((email) => accounts.get(email)?.userId).find((id) => id && id !== userId && !declined.has(`${contactId}:${id}`));
    if (match) accountOf.set(contactId, match);
  }
  for (const link of links) if (link.status === "linked") accountOf.set(link.contactId, link.personId);
  return pairDuplicates(rows, phonesOf, new Set(dismissals.map((row) => pairKey(row.contactAId, row.contactBId))), accountOf);
}

const person = (row: Row): DuplicatePerson => ({ id: row.id, name: row.name, emailAddress: row.emailAddress, title: row.title, organization: row.organization, avatarToken: row.avatarToken });

export async function findDuplicateSuggestions(userId: string): Promise<DuplicateSuggestion[]> {
  return (await loadPairs(userId)).slice(0, 100).map(({ a, b, basis }) => ({
    key: pairKey(a.id, b.id),
    basis,
    reason: basis === "account" ? "Both addresses belong to one MeetingOS account." : basis === "phone" ? "Same phone number" : "Same name only. Check that this is one person.",
    a: person(a),
    b: person(b),
  }));
}

export const countDuplicateSuggestions = async (userId: string): Promise<number> => Math.min((await loadPairs(userId)).length, 100);

export async function dismissDuplicate(userId: string, firstId: string, secondId: string): Promise<Result> {
  if (firstId === secondId || (await prisma.contact.count({ where: { userId, id: { in: [firstId, secondId] } } })) !== 2) return fail("not-found", "Contact not found.");
  const [contactAId, contactBId] = [firstId, secondId].sort() as [string, string];
  await prisma.contactDuplicateDismissal.createMany({ skipDuplicates: true, data: [{ userId, contactAId, contactBId }] });
  return { ok: true };
}

/* ─── Merging ───────────────────────────────────────────────────────────── */

const mergeInclude = {
  identities: true,
  tagAssignments: { include: { tag: { select: { label: true } } } },
  affiliations: { include: { organization: { select: { name: true } } } },
  contactNotes: { select: { id: true } },
  followUps: { select: { id: true } },
  eventParticipants: { select: { id: true } },
  mergedFrom: { select: { id: true } },
  links: { select: { id: true, personId: true, status: true } },
  shares: { select: { id: true, organizationId: true } },
  invitations: { select: { id: true } },
} satisfies Prisma.ContactInclude;

type Loaded = Prisma.ContactGetPayload<{ include: typeof mergeInclude }>;

async function loadBoth(tx: Prisma.TransactionClient, userId: string, survivorId: string, mergedId: string): Promise<{ survivor: Loaded; merged: Loaded } | null> {
  const rows = await tx.contact.findMany({ where: { userId, id: { in: [survivorId, mergedId] } }, include: mergeInclude });
  const survivor = rows.find((row) => row.id === survivorId);
  const merged = rows.find((row) => row.id === mergedId);
  return survivor && merged && survivor !== merged ? { survivor, merged } : null;
}

const linkedTo = (contact: Loaded) => contact.links.find((link) => link.status === "linked") ?? null;

const refusal = (survivor: Loaded, merged: Loaded): string | null =>
  linkedTo(survivor) && linkedTo(merged)
    ? "They are linked to two different MeetingOS accounts, so they are two people. Unlink one first if that is wrong."
    : survivor.mergedIntoId || merged.mergedIntoId ? "One of them was already merged." : survivor.archivedAt || merged.archivedAt ? "Restore the archived person first." : null;

/** Which of the two values is kept for a field both have. */
export type FieldChoices = Partial<Record<TrackedField, "survivor" | "merged">>;
/** Organization follows the primary role, so it is not a separate choice. */
export const CHOOSABLE = ["name", "title", "phone", "location", "website"] as const satisfies readonly TrackedField[];

export interface MergePreview {
  survivor: DuplicatePerson;
  merged: DuplicatePerson;
  fields: { field: TrackedField; survivorValue: string; mergedValue: string; conflict: boolean }[];
  addresses: string[];
  tags: string[];
  roles: string[];
  notes: number;
  followUps: number;
  meetings: number;
}

const newFor = <T,>(mine: T[], theirs: T[], key: (item: T) => string): T[] => {
  const known = new Set(mine.map(key));
  return theirs.filter((item) => !known.has(key(item)));
};

export async function previewMerge(userId: string, survivorId: string, mergedId: string): Promise<Result<{ preview: MergePreview }>> {
  const both = await loadBoth(prisma, userId, survivorId, mergedId);
  if (!both) return fail("not-found", "Contact not found.");
  const { survivor, merged } = both;
  const refused = refusal(survivor, merged);
  if (refused) return fail("conflict", refused);
  return {
    ok: true,
    preview: {
      survivor: person(survivor),
      merged: person(merged),
      fields: CHOOSABLE.map((field) => {
        const [mine, theirs] = [survivor[field] ?? "", merged[field] ?? ""];
        return { field, survivorValue: mine, mergedValue: theirs, conflict: Boolean(mine && theirs && mine !== theirs) };
      }),
      addresses: [...new Set([merged.emailAddress, ...merged.identities.map((item) => item.value)])],
      tags: newFor(survivor.tagAssignments, merged.tagAssignments, (item) => item.tagId).map((item) => item.tag.label),
      roles: newFor(survivor.affiliations, merged.affiliations, (item) => item.organizationId).map((item) => (item.title ? `${item.title}, ${item.organization.name}` : item.organization.name)),
      notes: merged.contactNotes.length,
      followUps: merged.followUps.length,
      meetings: merged.eventParticipants.length,
    },
  };
}

interface Snapshot {
  version: 2;
  contact: { id: string; name: string };
  /** The kept person's fields as they were, and as the merge set them. */
  before: Record<string, string | null>;
  after: Record<string, string | null>;
  moved: { identities: string[]; affiliations: string[]; tags: string[]; notes: string[]; eventParticipants: string[]; followUps: string[]; earlierMerges: string[]; links?: string[]; shares?: string[]; invitations?: string[] };
  /** Rows that lost their "primary" mark because the kept person has one. */
  primaries: { identities: string[]; affiliations: string[] };
  /** Address rows made for this merge. */
  createdIdentities: string[];
}

/** One merge or undo at a time per user. */
const lock = (tx: Prisma.TransactionClient, userId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`people-merge:${userId}`}))`;

export async function executeMerge(userId: string, survivorId: string, mergedId: string, choices: FieldChoices = {}): Promise<Result<{ mergeId: string }>> {
  const result = await prisma.$transaction(async (tx): Promise<Result<{ mergeId: string }>> => {
    await lock(tx, userId);
    const both = await loadBoth(tx, userId, survivorId, mergedId);
    if (!both) return fail("not-found", "Contact not found.");
    const { survivor, merged } = both;
    const refused = refusal(survivor, merged);
    if (refused) return fail("conflict", refused);

    const taken = CHOOSABLE.filter((field) => merged[field] && merged[field] !== survivor[field] && (choices[field] === "merged" || !survivor[field]));
    const hasRole = survivor.affiliations.some((item) => item.isPrimary);
    const roles = newFor(survivor.affiliations, merged.affiliations, (item) => item.organizationId);
    const tags = newFor(survivor.tagAssignments, merged.tagAssignments, (item) => item.tagId);
    const moved: Snapshot["moved"] = {
      identities: merged.identities.map((item) => item.id),
      affiliations: roles.map((item) => item.id),
      tags: tags.map((item) => item.id),
      notes: merged.contactNotes.map((item) => item.id),
      eventParticipants: merged.eventParticipants.map((item) => item.id),
      followUps: merged.followUps.map((item) => item.id),
      earlierMerges: merged.mergedFrom.map((item) => item.id),
      // What the owner said about an account stays true for the person who is kept.
      links: newFor(survivor.links, merged.links, (item) => item.personId).map((item) => item.id),
      shares: newFor(survivor.shares, merged.shares, (item) => item.organizationId).map((item) => item.id),
      invitations: merged.invitations.map((item) => item.id),
    };
    const primaries = {
      identities: merged.identities.filter((item) => item.isPrimary).map((item) => item.id),
      affiliations: hasRole ? roles.filter((item) => item.isPrimary).map((item) => item.id) : [],
    };
    const to = { data: { contactId: survivor.id } };
    await tx.contactIdentity.updateMany({ where: { id: { in: moved.identities } }, data: { contactId: survivor.id, isPrimary: false } });
    // The main address may never have been listed as an identity.
    const createdIdentities = merged.identities.some((item) => item.kind === "email" && item.value === merged.emailAddress.toLowerCase())
      ? []
      : (
          await tx.contactIdentity.createManyAndReturn({
            skipDuplicates: true,
            data: [{ userId, contactId: survivor.id, kind: "email", value: merged.emailAddress.toLowerCase(), source: merged.source }],
            select: { id: true },
          })
        ).map((item) => item.id);
    if (moved.affiliations.length) await tx.contactAffiliation.updateMany({ where: { id: { in: moved.affiliations } }, data: { contactId: survivor.id, ...(hasRole ? { isPrimary: false } : {}) } });
    if (moved.tags.length) await tx.contactTagAssignment.updateMany({ where: { id: { in: moved.tags } }, ...to });
    if (moved.notes.length) await tx.contactNote.updateMany({ where: { id: { in: moved.notes } }, ...to });
    if (moved.eventParticipants.length) await tx.eventParticipant.updateMany({ where: { id: { in: moved.eventParticipants } }, ...to });
    if (moved.followUps.length) await tx.followUp.updateMany({ where: { id: { in: moved.followUps } }, ...to });
    if (moved.links!.length) await tx.contactLink.updateMany({ where: { id: { in: moved.links } }, ...to });
    if (moved.shares!.length) await tx.contactShare.updateMany({ where: { id: { in: moved.shares } }, ...to });
    if (moved.invitations!.length) await tx.contactInvitation.updateMany({ where: { id: { in: moved.invitations } }, ...to });
    if (moved.earlierMerges.length) await tx.contact.updateMany({ where: { id: { in: moved.earlierMerges } }, data: { mergedIntoId: survivor.id } });

    const later = merged.lastInteractionAt && (!survivor.lastInteractionAt || merged.lastInteractionAt > survivor.lastInteractionAt) ? merged.lastInteractionAt : survivor.lastInteractionAt;
    const before = {
      ...Object.fromEntries(CHOOSABLE.map((field) => [field, survivor[field]])),
      organization: survivor.organization,
      lastInteractionAt: survivor.lastInteractionAt?.toISOString() ?? null,
      fieldSourcesJson: survivor.fieldSourcesJson,
    };
    let sources = survivor.fieldSourcesJson;
    for (const field of taken) sources = markFields(sources, [field], readFieldSources(merged.fieldSourcesJson)[field]?.source ?? merged.source);
    const fields = Object.fromEntries(taken.map((field) => [field, merged[field]])) as Partial<Record<(typeof CHOOSABLE)[number], string>>;
    const organization = hasRole ? survivor.organization : (roles.find((item) => item.isPrimary)?.organization.name ?? survivor.organization ?? merged.organization);
    await tx.contact.update({ where: { id: survivor.id }, data: { ...fields, organization, lastInteractionAt: later, isStarred: survivor.isStarred || merged.isStarred, fieldSourcesJson: sources } });
    await tx.contact.update({ where: { id: merged.id }, data: { archivedAt: new Date(), mergedIntoId: survivor.id } });

    const snapshot: Snapshot = {
      version: 2,
      contact: { id: merged.id, name: merged.name },
      before: { ...before, isStarred: survivor.isStarred ? "yes" : null },
      after: {
        ...before,
        ...fields,
        organization,
        lastInteractionAt: later?.toISOString() ?? null,
        fieldSourcesJson: sources,
        isStarred: survivor.isStarred || merged.isStarred ? "yes" : null,
      },
      moved,
      primaries,
      createdIdentities,
    };
    const record = await tx.contactMergeRecord.create({
      data: { userId, survivingContactId: survivor.id, mergedContactId: merged.id, reason: "manual", snapshotJson: JSON.stringify(snapshot) },
      select: { id: true },
    });
    return { ok: true, mergeId: record.id };
  }, TX);
  if (result.ok) await writeAudit({ userId, action: "contact.merge", targetType: "contact", targetId: survivorId, metadata: { mergedContactId: mergedId, mergeId: result.mergeId } });
  return result;
}

/**
 * Puts the merged person back. Everything that came with them returns, as
 * long as it is still with the kept person; what was added or edited after
 * the merge stays where it is.
 */
export async function revertMerge(userId: string, mergeId: string): Promise<Result<{ contactId: string }>> {
  const result = await prisma.$transaction(async (tx): Promise<Result<{ contactId: string }>> => {
    await lock(tx, userId);
    const record = await tx.contactMergeRecord.findFirst({ where: { id: mergeId, userId } });
    if (!record) return fail("not-found", "This merge was not found.");
    if (record.reversedAt) return fail("conflict", "This merge was already undone.");
    const [survivor, merged] = await Promise.all([
      tx.contact.findFirst({ where: { id: record.survivingContactId, userId } }),
      tx.contact.findFirst({ where: { id: record.mergedContactId, userId } }),
    ]);
    if (!survivor || !merged) return fail("conflict", "One of the two was deleted, so this merge can't be undone.");
    if (survivor.mergedIntoId) return fail("conflict", `${survivor.name} was merged again since. Undo that merge first.`);

    let snapshot: Partial<Snapshot> & { movedFollowUpIds?: string[] };
    try {
      snapshot = JSON.parse(record.snapshotJson) as typeof snapshot;
    } catch {
      return fail("invalid", "The record of this merge can't be read.");
    }
    const moved = snapshot.moved;
    const back = (ids: string[] | undefined) => ({ where: { id: { in: ids ?? [] }, contactId: survivor.id }, data: { contactId: merged.id } });
    await tx.contactIdentity.deleteMany({ where: { id: { in: snapshot.createdIdentities ?? [] }, contactId: survivor.id } });
    await tx.contactIdentity.updateMany(back(moved?.identities));
    await tx.contactAffiliation.updateMany(back(moved?.affiliations));
    await tx.contactTagAssignment.updateMany(back(moved?.tags));
    await tx.contactNote.updateMany(back(moved?.notes));
    await tx.eventParticipant.updateMany(back(moved?.eventParticipants));
    await tx.followUp.updateMany(back(moved?.followUps ?? snapshot.movedFollowUpIds));
    await tx.contactLink.updateMany(back(moved?.links));
    await tx.contactShare.updateMany(back(moved?.shares));
    await tx.contactInvitation.updateMany(back(moved?.invitations));
    if (moved?.earlierMerges?.length) await tx.contact.updateMany({ where: { id: { in: moved.earlierMerges }, mergedIntoId: survivor.id }, data: { mergedIntoId: merged.id } });
    if (snapshot.primaries?.identities.length) await tx.contactIdentity.updateMany({ where: { id: { in: snapshot.primaries.identities }, contactId: merged.id }, data: { isPrimary: true } });
    if (snapshot.primaries?.affiliations.length) await tx.contactAffiliation.updateMany({ where: { id: { in: snapshot.primaries.affiliations }, contactId: merged.id }, data: { isPrimary: true } });

    if (snapshot.before && snapshot.after) {
      const { before, after } = snapshot;
      const untouched = (key: string, current: string | null) => before[key] !== after[key] && current === after[key];
      await tx.contact.update({
        where: { id: survivor.id },
        data: {
          ...Object.fromEntries([...TRACKED_FIELDS].filter((field) => untouched(field, survivor[field])).map((field) => [field, before[field] ?? (field === "name" ? survivor.name : null)])),
          ...(untouched("lastInteractionAt", survivor.lastInteractionAt?.toISOString() ?? null) ? { lastInteractionAt: before.lastInteractionAt ? new Date(before.lastInteractionAt) : null } : {}),
          ...(untouched("fieldSourcesJson", survivor.fieldSourcesJson) ? { fieldSourcesJson: before.fieldSourcesJson! } : {}),
          ...(untouched("isStarred", survivor.isStarred ? "yes" : null) ? { isStarred: before.isStarred === "yes" } : {}),
        },
      });
    }
    await tx.contact.update({ where: { id: merged.id }, data: { archivedAt: null, mergedIntoId: null } });
    await tx.contactMergeRecord.update({ where: { id: record.id }, data: { reversedAt: new Date() } });
    return { ok: true, contactId: merged.id };
  }, TX);
  if (result.ok) await writeAudit({ userId, action: "contact.merge.revert", targetType: "contact", targetId: result.contactId, metadata: { mergeId } });
  return result;
}

export interface MergeHistoryEntry {
  id: string;
  keptId: string | null;
  keptName: string;
  mergedName: string;
  mergedAt: string;
  reversedAt: string | null;
}

export async function listMergeHistory(userId: string): Promise<MergeHistoryEntry[]> {
  const records = await prisma.contactMergeRecord.findMany({ where: { userId }, orderBy: { mergedAt: "desc" }, take: 30 });
  const contacts = await prisma.contact.findMany({
    where: { userId, id: { in: records.flatMap((record) => [record.survivingContactId, record.mergedContactId]) } },
    select: { id: true, name: true },
  });
  const nameOf = new Map(contacts.map((contact) => [contact.id, contact.name]));
  return records.map((record) => ({
    id: record.id,
    keptId: nameOf.has(record.survivingContactId) ? record.survivingContactId : null,
    keptName: nameOf.get(record.survivingContactId) ?? "Deleted person",
    mergedName: nameOf.get(record.mergedContactId) ?? "Deleted person",
    mergedAt: record.mergedAt.toISOString(),
    reversedAt: record.reversedAt?.toISOString() ?? null,
  }));
}
