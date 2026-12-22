import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";
import { labelKey, normalizeEmail, normalizePhone, isValidEmail } from "./model";

/**
 * Contact import & export (Phase 8, Part 14).
 *
 * Import: CSV parsed server-side, field-mapped client-side, validated, then
 * committed as either a new contact or an explicit update preview the user
 * confirmed. Nothing is silently overwritten: rows matching an existing email
 * are reported as "update" candidates and only applied when the user confirms
 * that mode. Export: the user's own contact fields only — note bodies and
 * source message content are never included.
 */

export interface ParsedCsvRow {
  rowNumber: number;
  values: Record<string, string>;
}

export interface ParsedCsv {
  headers: string[];
  rows: ParsedCsvRow[];
}

/** Minimal RFC-4180-ish CSV parser (quoted fields, embedded commas/quotes). */
export function parseCsv(text: string, maxRows = 500): ParsedCsv {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  const src = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim() !== ""));
  const headers = (nonEmpty.shift() ?? []).map((h) => h.trim());
  return {
    headers,
    rows: nonEmpty.slice(0, maxRows).map((cells, index) => {
      const values: Record<string, string> = {};
      headers.forEach((header, i) => {
        values[header] = (cells[i] ?? "").trim();
      });
      return { rowNumber: index + 1, values };
    }),
  };
}

export interface ImportRowResult {
  rowNumber: number;
  name: string;
  email: string;
  status: "valid-new" | "valid-update" | "invalid" | "duplicate-in-file";
  issue?: string;
}

export interface ImportMapping {
  name: string;
  email: string;
  title?: string;
  organization?: string;
  phone?: string;
  location?: string;
}

/** Validate + duplicate-check mapped rows without writing anything. */
export async function planImport(
  userId: string,
  mapping: ImportMapping,
  rows: ParsedCsvRow[],
): Promise<ImportRowResult[]> {
  const seenEmails = new Set<string>();
  const results: ImportRowResult[] = [];
  for (const row of rows) {
    const name = (mapping.name ? row.values[mapping.name] ?? "" : "").trim();
    const email = normalizeEmail(mapping.email ? row.values[mapping.email] ?? "" : "");
    if (!name && !email) {
      results.push({ rowNumber: row.rowNumber, name: name || "(empty)", email: email || "(empty)", status: "invalid", issue: "Row is empty." });
      continue;
    }
    if (!email || !isValidEmail(email)) {
      results.push({ rowNumber: row.rowNumber, name, email: email || "(missing)", status: "invalid", issue: "A valid email address is required." });
      continue;
    }
    if (!name) {
      results.push({ rowNumber: row.rowNumber, name: email.split("@")[0] ?? email, email, status: "valid-new" });
      continue;
    }
    if (seenEmails.has(email)) {
      results.push({ rowNumber: row.rowNumber, name, email, status: "duplicate-in-file", issue: "Same email appears earlier in the file." });
      continue;
    }
    seenEmails.add(email);
    const existing = await prisma.contact.findUnique({
      where: { userId_emailAddress: { userId, emailAddress: email } },
      select: { id: true, archivedAt: true },
    });
    results.push({
      rowNumber: row.rowNumber,
      name,
      email,
      status: existing ? "valid-update" : "valid-new",
      issue: existing?.archivedAt ? "Existing contact is archived — it will be restored." : undefined,
    });
  }
  return results;
}

export interface ImportCommitResult {
  created: number;
  updated: number;
  restored: number;
  skipped: number;
  organizationsCreated: number;
}

export async function commitImport(
  userId: string,
  mapping: ImportMapping,
  rows: ParsedCsvRow[],
  mode: "new-only" | "new-and-update",
): Promise<ImportCommitResult> {
  const result: ImportCommitResult = { created: 0, updated: 0, restored: 0, skipped: 0, organizationsCreated: 0 };

  for (const row of rows) {
    const name = (mapping.name ? row.values[mapping.name] ?? "" : "").trim();
    const email = normalizeEmail(mapping.email ? row.values[mapping.email] ?? "" : "");
    if (!email || !isValidEmail(email)) {
      result.skipped += 1;
      continue;
    }
    const title = (mapping.title ? row.values[mapping.title] ?? "" : "").trim();
    const organization = (mapping.organization ? row.values[mapping.organization] ?? "" : "").trim();
    const phoneRaw = (mapping.phone ? row.values[mapping.phone] ?? "" : "").trim();
    const location = (mapping.location ? row.values[mapping.location] ?? "" : "").trim();
    const resolvedName = name || (email.split("@")[0] ?? email);

    // Resolve an organization entity for the affiliation (name-keyed upsert).
    let organizationId: string | null = null;
    if (organization) {
      const nameKey = labelKey(organization);
      const existingOrg = await prisma.contactOrganization.findUnique({
        where: { userId_nameKey: { userId, nameKey } },
        select: { id: true },
      });
      if (existingOrg) {
        organizationId = existingOrg.id;
      } else {
        const org = await prisma.contactOrganization.create({
          data: { userId, name: organization, nameKey },
          select: { id: true },
        });
        organizationId = org.id;
        result.organizationsCreated += 1;
      }
    }

    const existing = await prisma.contact.findUnique({
      where: { userId_emailAddress: { userId, emailAddress: email } },
      include: { affiliations: { select: { organizationId: true } } },
    });

    if (existing) {
      if (mode === "new-only") {
        result.skipped += 1;
        continue;
      }
      await prisma.contact.update({
        where: { id: existing.id },
        data: {
          name: name || existing.name,
          title: title || existing.title,
          organization: organization || existing.organization,
          phone: phoneRaw ? existing.phone || phoneRaw : existing.phone,
          location: location || existing.location,
          ...(existing.archivedAt ? { archivedAt: null, mergedIntoId: null } : {}),
        },
      });
      if (existing.archivedAt) result.restored += 1;
      else result.updated += 1;
    } else {
      const contact = await prisma.contact.create({
        data: {
          userId,
          emailAddress: email,
          name: resolvedName,
          title: title || null,
          organization: organization || null,
          phone: phoneRaw || null,
          location: location || null,
          source: "import",
        },
      });
      result.created += 1;
      await prisma.contactIdentity.upsert({
        where: { userId_kind_value: { userId, kind: "email", value: email } },
        create: { userId, contactId: contact.id, kind: "email", value: email, source: "import" },
        update: {},
      });
    }

    // Attach the affiliation when an organization was provided.
    if (organizationId) {
      const target =
        existing ??
        (await prisma.contact.findUnique({ where: { userId_emailAddress: { userId, emailAddress: email } } }));
      if (target) {
        await prisma.contactAffiliation.upsert({
          where: { contactId_organizationId: { contactId: target.id, organizationId } },
          create: { contactId: target.id, organizationId, title },
          update: {},
        });
      }
    }
  }

  await writeAudit({
    userId,
    action: "contact.import",
    targetType: "contact",
    metadata: { ...result, mode },
  });
  return result;
}

/** CSV export of permitted contact fields (no note bodies, no message content). */
export async function exportContactsCsv(userId: string): Promise<string> {
  const contacts = await prisma.contact.findMany({
    where: { userId, mergedIntoId: null },
    include: {
      identities: { where: { kind: "email" }, select: { value: true } },
      affiliations: { include: { organization: { select: { name: true } } }, orderBy: [{ isPrimary: "desc" }] },
      tagAssignments: { include: { tag: { select: { label: true } } } },
    },
    orderBy: { name: "asc" },
  });

  const header = ["Name", "Email", "Additional emails", "Phone", "Title", "Organization", "Location", "Tags", "Starred", "Archived", "Added"];
  const lines = [header.join(",")];
  for (const contact of contacts) {
    const extraEmails = contact.identities.map((i) => i.value).filter((v) => v !== contact.emailAddress);
    const orgs = contact.affiliations.map((a) => `${a.organization.name}${a.endDate ? " (former)" : ""}`);
    const cells = [
      contact.name,
      contact.emailAddress,
      extraEmails.join("; "),
      contact.phone ?? "",
      contact.title ?? "",
      orgs.join("; ") || (contact.organization ?? ""),
      contact.location ?? "",
      contact.tagAssignments.map((t) => t.tag.label).join("; "),
      contact.isStarred ? "yes" : "no",
      contact.archivedAt ? "yes" : "no",
      contact.createdAt.toISOString().slice(0, 10),
    ].map(csvCell);
    lines.push(cells.join(","));
  }

  await writeAudit({ userId, action: "contact.export", targetType: "contact", metadata: { count: contacts.length } });
  return lines.join("\n");
}

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** Shared normalization for API inputs. */
export { normalizePhone };
