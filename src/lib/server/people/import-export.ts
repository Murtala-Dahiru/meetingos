import { randomUUID } from "node:crypto";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { TX } from "./contacts";
import { comparableName } from "./duplicates";
import { ownersOfEmails } from "./identities";
import { isValidEmail, labelKey, markFields, normalizeEmail, normalizePhone, normalizeWebsite, TRACKED_FIELDS, type TrackedField } from "./model";
import { isVCard, parseVCards, writeVCards, type CardPerson } from "./vcard";

/**
 * CSV import and export. The plan says for each row what would happen and
 * shows every value that differs; the import follows the same plan. Rows are
 * matched by address only. Existing values are kept unless the user chose to
 * replace them. Exports hold contact fields, never notes, messages or
 * anything from a meeting.
 */

export const MAX_ROWS = 2000;
export const IMPORT_FIELDS = ["name", "email", "title", "organization", "phone", "location", "website", "tags"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
/** Column number per field. */
export type ImportMapping = Partial<Record<ImportField, number>>;
export type ImportMode = "new-only" | "fill" | "replace";

/** Where the people of an import come from, kept with each value. */
export const IMPORT_SOURCES = ["import", "vcard", "google-contacts", "outlook-contacts"] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

const CARD_HEADER = ["Name", "Email", "Title", "Organization", "Phone", "Location", "Website", "Tags"];
const cardCells = (person: CardPerson) => [person.name, person.emails.join("; "), person.title, person.organization, person.phone, person.location, person.website, person.tags.join("; ")];

/** An address book in the form the import reads. Goes back to its owner only. */
export const cardsToCsv = (people: CardPerson[]) => [CARD_HEADER, ...people.map(cardCells)].map((cells) => cells.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(",")).join("\n");

/** CSV or vCard, whichever the file is. */
export const parsePeople = (text: string): string[][] => (isVCard(text) ? [CARD_HEADER, ...parseVCards(text).map(cardCells)] : parseCsv(text));

export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const separator = separatorOf(source.slice(0, source.indexOf("\n") >>> 0));
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (char === separator || char === "\n") {
      row.push(field.trim());
      field = "";
      if (char === "\n") {
        rows.push(row);
        row = [];
      }
    } else field += char;
  }
  if (field || row.length) rows.push([...row, field.trim()]);
  return rows.filter((cells) => cells.some(Boolean));
}

/** Spreadsheets in many countries write semicolons or tabs. */
function separatorOf(header: string): string {
  const count = (char: string) => header.split(char).length;
  return [",", ";", "\t"].reduce((best, char) => (count(char) > count(best) ? char : best), ",");
}

const HEADERS: Record<ImportField, RegExp> = {
  name: /^(full |display )?name$|^contact$/i,
  email: /^(primary |work )?e-?mail( ?address)?( ?1)?( - value)?$/i,
  title: /^(job )?title$|^role$|^position$/i,
  organization: /^(organi[sz]ation|company)( name)?( ?1 - name)?$|^employer$/i,
  phone: /^(work |business |mobile |primary )?(phone|telephone|mobile)( number)?( ?1 - value)?$/i,
  location: /^location$|^city$|^address$/i,
  website: /^web ?(site|page)( ?1 - value)?$|^url$/i,
  tags: /^tags?$|^labels?$/i,
};
export function guessMapping(headers: string[]): ImportMapping {
  return Object.fromEntries(
    IMPORT_FIELDS.flatMap((field) => {
      const index = headers.findIndex((header) => HEADERS[field].test(header.trim()));
      return index < 0 ? [] : [[field, index]];
    }),
  );
}

export interface PlannedRow {
  /** Line in the file, counting the header as 1. */
  line: number;
  name: string;
  email: string;
  outcome: "new" | "existing" | "invalid" | "repeated";
  /** Why it is skipped, or what to look at. */
  note: string | null;
  contactId: string | null;
  /** Blanks this row could fill, and values that differ. */
  fills: { field: TrackedField; value: string }[];
  conflicts: { field: TrackedField; current: string; incoming: string }[];
}

interface Values extends Record<TrackedField, string> {
  email: string;
  /** Other addresses in the same cell. */
  moreEmails: string[];
  tags: string[];
}

const readRow = (cells: string[], mapping: ImportMapping): Values => {
  const at = (field: ImportField, max: number) => (mapping[field] === undefined ? "" : (cells[mapping[field]!] ?? "").slice(0, max).trim());
  const emails = [...new Set(at("email", 1000).split(/[;,\s]+/).map(normalizeEmail).filter(Boolean))];
  const email = emails.find(isValidEmail) ?? emails[0] ?? "";
  return {
    name: at("name", 120),
    email,
    moreEmails: emails.filter((item) => item !== email && isValidEmail(item)).slice(0, 10),
    title: at("title", 120),
    organization: at("organization", 160),
    phone: at("phone", 40),
    location: at("location", 120),
    website: normalizeWebsite(at("website", 300)) ?? "",
    tags: [...new Map(at("tags", 400).split(/[;,|]/).map((tag) => tag.trim().slice(0, 40)).filter(Boolean).map((tag) => [labelKey(tag), tag])).values()].slice(0, 20),
  };
};

export async function planImport(userId: string, ownEmail: string, rows: string[][], mapping: ImportMapping): Promise<{ row: PlannedRow; values: Values }[]> {
  const all = rows.map((cells) => readRow(cells, mapping));
  const emails = all.flatMap((values) => [values.email, ...values.moreEmails]).filter(isValidEmail);
  const owners = await ownersOfEmails(userId, emails);
  const [contacts, names] = await Promise.all([
    prisma.contact.findMany({ where: { userId, id: { in: [...owners.values()].map((owner) => owner.id) } }, select: { id: true, name: true, title: true, organization: true, phone: true, location: true, website: true } }),
    prisma.contact.findMany({ where: { userId, mergedIntoId: null }, select: { id: true, name: true, emailAddress: true } }),
  ]);
  const contactOf = new Map(contacts.map((contact) => [contact.id, contact]));
  const namesakes = new Map(names.flatMap((contact) => (comparableName(contact.name) ? [[comparableName(contact.name)!, contact] as const] : [])));
  const seen = new Set<string>();
  return all.map((values, index) => {
    const row: PlannedRow = { line: index + 2, name: values.name || values.email.split("@")[0]!, email: values.email, outcome: "new", note: null, contactId: null, fills: [], conflicts: [] };
    const skip = (outcome: "invalid" | "repeated", note: string) => ({ row: { ...row, outcome, note }, values });
    if (!values.email) return skip("invalid", "No email address");
    if (!isValidEmail(values.email)) return skip("invalid", "Not a valid email address");
    if (values.email === normalizeEmail(ownEmail)) return skip("invalid", "This is your own address");
    const owner = [values.email, ...values.moreEmails].map((email) => owners.get(email)).find(Boolean);
    const identity = owner?.id ?? values.email;
    if (seen.has(identity)) return skip("repeated", "The same person is on an earlier line");
    seen.add(identity);
    const contact = owner && contactOf.get(owner.id);
    if (!owner || !contact) {
      const namesake = namesakes.get(comparableName(values.name) ?? "");
      return { row: { ...row, note: namesake ? `You know another ${namesake.name}, ${namesake.emailAddress}` : null }, values };
    }
    row.outcome = "existing";
    row.contactId = owner.id;
    row.name = contact.name;
    if (owner.archived) row.note = "Archived. It stays archived.";
    for (const field of TRACKED_FIELDS) {
      const incoming = values[field];
      const current = contact[field] ?? "";
      if (!incoming || labelKey(incoming) === labelKey(current)) continue;
      // A contact named by its address has no real name yet.
      if (!current || (field === "name" && current.includes("@"))) row.fills.push({ field, value: incoming });
      else row.conflicts.push({ field, current, incoming });
    }
    return { row, values };
  });
}

export interface ImportResult {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
}

export async function commitImport(userId: string, ownEmail: string, rows: string[][], mapping: ImportMapping, mode: ImportMode, source: ImportSource = "import"): Promise<ImportResult> {
  const plan = await planImport(userId, ownEmail, rows, mapping);
  const fresh = plan.filter((item) => item.row.outcome === "new");
  const changes =
    mode === "new-only"
      ? []
      : plan.flatMap(({ row, values }) => {
          if (row.outcome !== "existing") return [];
          const fields = [...row.fills, ...(mode === "replace" ? row.conflicts.map((item) => ({ field: item.field, value: item.incoming })) : [])];
          return fields.length || values.tags.length || values.moreEmails.length ? [{ contactId: row.contactId!, fields, values }] : [];
        });

  const organizationNames = new Map<string, string>();
  const tagNames = new Map<string, string>();
  const note = (values: Values, organization: string) => {
    if (organization) organizationNames.set(labelKey(organization), organization);
    for (const tag of values.tags) tagNames.set(labelKey(tag), tag);
  };
  for (const item of fresh) note(item.values, item.values.organization);
  for (const item of changes) note(item.values, item.fields.find((field) => field.field === "organization")?.value ?? "");

  const phones = await prisma.contactIdentity.findMany({ where: { userId, kind: "phone", value: { in: fresh.map((item) => normalizePhone(item.values.phone)).filter(Boolean) } }, select: { value: true } });
  const takenPhones = new Set(phones.map((item) => item.value));

  const result = await prisma.$transaction(async (tx) => {
    await tx.contactOrganization.createMany({ skipDuplicates: true, data: [...organizationNames].map(([nameKey, name]) => ({ userId, nameKey, name })) });
    await tx.contactTag.createMany({ skipDuplicates: true, data: [...tagNames].map(([key, label]) => ({ userId, labelKey: key, label, colorToken: "slate" })) });
    const organizationId = new Map((await tx.contactOrganization.findMany({ where: { userId, nameKey: { in: [...organizationNames.keys()] } }, select: { id: true, nameKey: true } })).map((row) => [row.nameKey, row.id]));
    const tagId = new Map((await tx.contactTag.findMany({ where: { userId, labelKey: { in: [...tagNames.keys()] } }, select: { id: true, labelKey: true } })).map((row) => [row.labelKey, row.id]));

    const people = fresh.map(({ row, values }) => ({ id: randomUUID(), name: row.name, values }));
    const { count: created } = await tx.contact.createMany({
      skipDuplicates: true,
      data: people.map(({ id, name, values }) => ({
        id,
        userId,
        emailAddress: values.email,
        name,
        title: values.title || null,
        organization: values.organization || null,
        phone: values.phone || null,
        location: values.location || null,
        website: values.website || null,
        source,
        fieldSourcesJson: markFields("{}", TRACKED_FIELDS.filter((field) => values[field]), source),
      })),
    });
    // Somebody else may have added one of these addresses since the plan.
    const present = created === people.length ? people : await tx.contact.findMany({ where: { id: { in: people.map((item) => item.id) } }, select: { id: true } }).then((rows) => people.filter((item) => rows.some((row) => row.id === item.id)));
    await tx.contactIdentity.createMany({
      skipDuplicates: true,
      data: present.flatMap(({ id, values }) => {
        const phone = normalizePhone(values.phone);
        const isNew = phone && !takenPhones.has(phone);
        if (isNew) takenPhones.add(phone);
        return [
          { userId, contactId: id, kind: "email", value: values.email, source, isPrimary: true },
          ...(isNew ? [{ userId, contactId: id, kind: "phone", value: phone, source, isPrimary: true }] : []),
        ];
      }),
    });
    // Further addresses, unless somebody else has them already.
    const further = [...present.map(({ id, values }) => ({ contactId: id, values })), ...changes].flatMap(({ contactId, values }) => [values.email, ...values.moreEmails].map((value) => ({ userId, contactId, kind: "email", value, source })));
    await tx.contactIdentity.createMany({ skipDuplicates: true, data: further });
    const role = (contactId: string, organization: string, title: string) => {
      const id = organizationId.get(labelKey(organization));
      return id ? [{ contactId, organizationId: id, title, isPrimary: true }] : [];
    };
    await tx.contactAffiliation.createMany({ skipDuplicates: true, data: present.flatMap(({ id, values }) => role(id, values.organization, values.title)) });

    let updated = 0;
    const current = changes.length ? new Map((await tx.contact.findMany({ where: { id: { in: changes.map((item) => item.contactId) }, userId }, select: { id: true, fieldSourcesJson: true } })).map((row) => [row.id, row.fieldSourcesJson])) : new Map<string, string>();
    for (const { contactId, fields, values } of changes) {
      if (fields.length === 0) continue;
      const data = Object.fromEntries(fields.map((item) => [item.field, item.value])) as Partial<Record<TrackedField, string>>;
      await tx.contact.update({ where: { id: contactId }, data: { ...data, fieldSourcesJson: markFields(current.get(contactId) ?? "{}", fields.map((item) => item.field), source) } });
      if (data.organization) {
        await tx.contactAffiliation.updateMany({ where: { contactId }, data: { isPrimary: false } });
        const [created] = role(contactId, data.organization, values.title);
        if (created) await tx.contactAffiliation.upsert({ where: { contactId_organizationId: { contactId, organizationId: created.organizationId } }, create: created, update: { isPrimary: true, endDate: null } });
      }
      updated += 1;
    }
    const tagged = [...present.map((item) => ({ contactId: item.id, tags: item.values.tags })), ...changes.map((item) => ({ contactId: item.contactId, tags: item.values.tags }))];
    await tx.contactTagAssignment.createMany({ skipDuplicates: true, data: tagged.flatMap((item) => item.tags.flatMap((tag) => (tagId.has(labelKey(tag)) ? [{ contactId: item.contactId, tagId: tagId.get(labelKey(tag))! }] : []))) });
    return { created: present.length, updated };
  }, { ...TX, timeout: 280_000 });

  const existing = plan.filter((item) => item.row.outcome === "existing").length;
  const summary = { ...result, unchanged: existing - result.updated, skipped: plan.length - existing - result.created };
  await writeAudit({ userId, action: "contact.import", targetType: "contact", metadata: { ...summary, mode, source } });
  return summary;
}

/* ─── Export ────────────────────────────────────────────────────────────── */

/** Quotes a cell, and keeps spreadsheets from running it as a formula. */
export function csvCell(value: string): string {
  // A phone number like +44 20 is data, not a formula.
  const safe = /^[=+\-@\t\r]/.test(value) && !/^\+[\d\s().-]+$/.test(value) ? `'${value}` : value;
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

interface ExportOptions {
  archived?: boolean;
  tagId?: string | null;
  organizationId?: string | null;
}

const exported = (userId: string, options: ExportOptions) =>
  prisma.contact.findMany({
    where: {
      userId,
      mergedIntoId: null,
      ...(options.archived ? {} : { archivedAt: null }),
      ...(options.tagId ? { tagAssignments: { some: { tagId: options.tagId } } } : {}),
      ...(options.organizationId ? { affiliations: { some: { organizationId: options.organizationId } } } : {}),
    },
    include: { identities: { where: { kind: "email" }, select: { value: true } }, tagAssignments: { select: { tag: { select: { label: true } } } } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });

export async function exportContactsVCard(userId: string, options: ExportOptions = {}): Promise<string> {
  const contacts = await exported(userId, options);
  await writeAudit({ userId, action: "contact.export", targetType: "contact", metadata: { count: contacts.length, format: "vcard" } });
  return writeVCards(contacts.map((contact) => ({
    name: contact.name,
    emails: [...new Set([contact.emailAddress.toLowerCase(), ...contact.identities.map((item) => item.value)])],
    title: contact.title ?? "", organization: contact.organization ?? "", phone: contact.phone ?? "", location: contact.location ?? "", website: contact.website ?? "",
    tags: contact.tagAssignments.map((item) => item.tag.label),
  })));
}

export async function exportContactsCsv(userId: string, options: ExportOptions = {}): Promise<string> {
  const contacts = await exported(userId, options);
  const lines = [
    ["Name", "Email", "Other emails", "Title", "Organization", "Phone", "Location", "Website", "Tags", "Favorite", "Archived", "Added"],
    ...contacts.map((contact) => [
      contact.name,
      contact.emailAddress,
      contact.identities.map((item) => item.value).filter((value) => value !== contact.emailAddress.toLowerCase()).join("; "),
      contact.title ?? "",
      contact.organization ?? "",
      contact.phone ?? "",
      contact.location ?? "",
      contact.website ?? "",
      contact.tagAssignments.map((item) => item.tag.label).join("; "),
      contact.isStarred ? "yes" : "no",
      contact.archivedAt ? "yes" : "no",
      contact.createdAt.toISOString().slice(0, 10),
    ]),
  ];
  await writeAudit({ userId, action: "contact.export", targetType: "contact", metadata: { count: contacts.length } });
  // The mark tells Excel that the file is UTF-8.
  return `\uFEFF${lines.map((cells) => cells.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
