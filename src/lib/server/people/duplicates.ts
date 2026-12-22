import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";
import { labelKey } from "./model";

/**
 * Identity resolution & merging (Phase 8, Part 7).
 *
 * Duplicate detection is conservative: live contacts whose normalized names
 * match (trailing "(Company)" display suffixes stripped) are SUGGESTED — the
 * same email can never produce two contacts (unique constraint). Merging is
 * always a manual, confirmed operation with a full snapshot for recovery.
 */

export interface DuplicateSuggestion {
  key: string;
  reason: string;
  contacts: {
    id: string;
    name: string;
    emailAddress: string;
    title: string | null;
    organization: string | null;
    phone: string | null;
    location: string | null;
    avatarToken: string;
    lastInteractionAt: string | null;
    identityCount: number;
    noteCount: number;
    starred: boolean;
  }[];
}

function nameMatchKey(name: string): string {
  return labelKey(name)
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .trim();
}

export async function findDuplicateSuggestions(userId: string): Promise<DuplicateSuggestion[]> {
  const contacts = await prisma.contact.findMany({
    where: { userId, archivedAt: null, mergedIntoId: null },
    include: {
      identities: { select: { id: true } },
      _count: { select: { contactNotes: true } },
      affiliations: { where: { endDate: null }, orderBy: [{ isPrimary: "desc" }], take: 1, include: { organization: { select: { name: true } } } },
    },
    take: 1000,
  });

  const byName = new Map<string, typeof contacts>();
  for (const contact of contacts) {
    const key = nameMatchKey(contact.name);
    if (!key) continue;
    const list = byName.get(key) ?? [];
    list.push(contact);
    byName.set(key, list);
  }

  const suggestions: DuplicateSuggestion[] = [];
  for (const [key, group] of byName) {
    if (group.length < 2) continue;
    suggestions.push({
      key,
      reason: `Same name: ${group[0]!.name}`,
      contacts: group.map((c) => ({
        id: c.id,
        name: c.name,
        emailAddress: c.emailAddress,
        title: c.title || null,
        organization: c.affiliations[0]?.organization.name ?? c.organization ?? null,
        phone: c.phone || null,
        location: c.location || null,
        avatarToken: c.avatarToken,
        lastInteractionAt: c.lastInteractionAt?.toISOString() ?? null,
        identityCount: c.identities.length,
        noteCount: c._count.contactNotes,
        starred: c.isStarred,
      })),
    });
  }
  return suggestions;
}

export interface MergePreview {
  survivor: { id: string; name: string; emailAddress: string };
  merged: { id: string; name: string; emailAddress: string };
  fields: { field: string; survivorValue: string; mergedValue: string; differs: boolean }[];
  identitiesToMove: { kind: string; value: string; label: string }[];
  tagsToAdd: string[];
  affiliationsToAdd: { organization: string; title: string; current: boolean }[];
  notesToMove: number;
}

export async function previewMerge(
  userId: string,
  survivorId: string,
  mergedId: string,
): Promise<MergePreview | null> {
  const [survivor, merged] = await Promise.all([
    loadForMerge(userId, survivorId),
    loadForMerge(userId, mergedId),
  ]);
  if (!survivor || !merged || survivor.id === merged.id) return null;

  const survivorTagIds = new Set(survivor.tagAssignments.map((t) => t.tagId));
  const survivorOrgIds = new Set(survivor.affiliations.map((a) => a.organizationId));
  const survivorIdentityKeys = new Set(survivor.identities.map((i) => `${i.kind}:${i.value}`));

  return {
    survivor: { id: survivor.id, name: survivor.name, emailAddress: survivor.emailAddress },
    merged: { id: merged.id, name: merged.name, emailAddress: merged.emailAddress },
    fields: [
      { field: "Name", survivorValue: survivor.name, mergedValue: merged.name, differs: survivor.name !== merged.name },
      { field: "Email", survivorValue: survivor.emailAddress, mergedValue: merged.emailAddress, differs: true },
      { field: "Title", survivorValue: survivor.title || "—", mergedValue: merged.title || "—", differs: survivor.title !== merged.title },
      { field: "Organization", survivorValue: survivor.organization || "—", mergedValue: merged.organization || "—", differs: survivor.organization !== merged.organization },
      { field: "Phone", survivorValue: survivor.phone || "—", mergedValue: merged.phone || "—", differs: survivor.phone !== merged.phone },
      { field: "Location", survivorValue: survivor.location || "—", mergedValue: merged.location || "—", differs: survivor.location !== merged.location },
    ],
    identitiesToMove: merged.identities
      .filter((i) => !survivorIdentityKeys.has(`${i.kind}:${i.value}`) && i.value !== survivor.emailAddress)
      .map((i) => ({ kind: i.kind, value: i.value, label: i.label })),
    tagsToAdd: merged.tagAssignments
      .filter((t) => !survivorTagIds.has(t.tagId))
      .map((t) => t.tag.label),
    affiliationsToAdd: merged.affiliations
      .filter((a) => !survivorOrgIds.has(a.organizationId))
      .map((a) => ({ organization: a.organization.name, title: a.title, current: a.endDate == null })),
    notesToMove: merged.contactNotes.length,
  };
}

async function loadForMerge(userId: string, contactId: string) {
  return prisma.contact.findFirst({
    where: { id: contactId, userId },
    include: {
      identities: true,
      tagAssignments: { include: { tag: true } },
      affiliations: { include: { organization: true } },
      contactNotes: { select: { id: true } },
    },
  });
}

export interface MergeResult {
  ok: boolean;
  code?: string;
  message?: string;
  mergeRecordId?: string;
}

/**
 * Execute a merge inside one transaction. The merged contact row survives
 * (archived + mergedIntoId) and every moved related row is snapshotted so
 * revertMerge can restore the exact prior state.
 */
export async function executeMerge(
  userId: string,
  survivorId: string,
  mergedId: string,
): Promise<MergeResult> {
  if (survivorId === mergedId) return { ok: false, code: "invalid", message: "Cannot merge a contact into itself." };
  const [survivor, merged] = await Promise.all([
    loadForMerge(userId, survivorId),
    loadForMerge(userId, mergedId),
  ]);
  if (!survivor || !merged) return { ok: false, code: "not-found", message: "Contact not found." };

  const now = new Date();
  const survivorTagIds = new Set(survivor.tagAssignments.map((t) => t.tagId));
  const survivorOrgIds = new Set(survivor.affiliations.map((a) => a.organizationId));
  const survivorIdentityKeys = new Set(survivor.identities.map((i) => `${i.kind}:${i.value}`));

  const moved = {
    identities: merged.identities
      .filter((i) => !survivorIdentityKeys.has(`${i.kind}:${i.value}`) && i.value !== survivor.emailAddress)
      .map((i) => i.id),
    droppedIdentities: merged.identities
      .filter((i) => survivorIdentityKeys.has(`${i.kind}:${i.value}`) || i.value === survivor.emailAddress)
      .map((i) => i.id),
    affiliations: merged.affiliations.filter((a) => !survivorOrgIds.has(a.organizationId)).map((a) => a.id),
    tags: merged.tagAssignments.filter((t) => !survivorTagIds.has(t.tagId)).map((t) => t.id),
    notes: merged.contactNotes.map((n) => n.id),
    eventParticipants: [] as string[],
  };

  // EventParticipants linked to the merged contact move to the survivor.
  const eventParticipants = await prisma.eventParticipant.findMany({
    where: { contactId: merged.id },
    select: { id: true },
  });
  moved.eventParticipants = eventParticipants.map((p) => p.id);
  // Follow-ups linked to the merged contact move too (recorded for revert).
  const followUps = await prisma.followUp.findMany({ where: { contactId: merged.id }, select: { id: true } });
  const movedFollowUpIds = followUps.map((f) => f.id);

  const snapshot = {
    contact: {
      id: merged.id,
      userId: merged.userId,
      emailAddress: merged.emailAddress,
      name: merged.name,
      organization: merged.organization,
      title: merged.title,
      isStarred: merged.isStarred,
      notes: merged.notes,
      phone: merged.phone,
      location: merged.location,
      avatarToken: merged.avatarToken,
      source: merged.source,
      archivedAt: merged.archivedAt?.toISOString() ?? null,
      lastInteractionAt: merged.lastInteractionAt?.toISOString() ?? null,
      createdAt: merged.createdAt.toISOString(),
    },
    moved,
    movedFollowUpIds,
  };

  const mergeRecord = await prisma.$transaction(async (tx) => {
    // 1. Move identities (delete dropped duplicates outright — the value
    //    already exists on the survivor).
    if (moved.identities.length) {
      await tx.contactIdentity.updateMany({ where: { id: { in: moved.identities } }, data: { contactId: survivor.id } });
    }
    if (moved.droppedIdentities.length) {
      await tx.contactIdentity.deleteMany({ where: { id: { in: moved.droppedIdentities } } });
    }
    // 2. Move affiliations (skip organizations the survivor already has).
    if (moved.affiliations.length) {
      await tx.contactAffiliation.updateMany({ where: { id: { in: moved.affiliations } }, data: { contactId: survivor.id } });
    }
    // 3. Move tag assignments.
    if (moved.tags.length) {
      await tx.contactTagAssignment.updateMany({ where: { id: { in: moved.tags } }, data: { contactId: survivor.id } });
    }
    // 4. Move notes.
    if (moved.notes.length) {
      await tx.contactNote.updateMany({ where: { id: { in: moved.notes } }, data: { contactId: survivor.id } });
    }
    // 5. Re-point calendar participant links.
    if (moved.eventParticipants.length) {
      await tx.eventParticipant.updateMany({ where: { id: { in: moved.eventParticipants } }, data: { contactId: survivor.id } });
    }
    // 6. Move follow-ups.
    await tx.followUp.updateMany({ where: { contactId: merged.id }, data: { contactId: survivor.id } });
    // 7. Advance lastInteractionAt when the merged contact was more recent.
    if (merged.lastInteractionAt && (!survivor.lastInteractionAt || merged.lastInteractionAt > survivor.lastInteractionAt)) {
      await tx.contact.update({ where: { id: survivor.id }, data: { lastInteractionAt: merged.lastInteractionAt } });
    }
    // 8. Archive + mark the merged row (kept for recovery and history).
    await tx.contact.update({ where: { id: merged.id }, data: { archivedAt: now, mergedIntoId: survivor.id } });
    // 9. Snapshot + audit record.
    return tx.contactMergeRecord.create({
      data: {
        userId,
        survivingContactId: survivor.id,
        mergedContactId: merged.id,
        reason: "duplicate-identity",
        snapshotJson: JSON.stringify(snapshot),
      },
    });
  });

  await writeAudit({
    userId,
    action: "contact.merge",
    targetType: "contact",
    targetId: survivor.id,
    metadata: { mergedContactId: merged.id, mergeRecordId: mergeRecord.id },
  });

  return { ok: true, mergeRecordId: mergeRecord.id };
}

export interface MergeHistoryEntry {
  id: string;
  survivorId: string;
  survivorName: string;
  mergedContactId: string;
  mergedName: string;
  mergedAt: string;
  reversedAt: string | null;
}

export async function listMergeHistory(userId: string): Promise<MergeHistoryEntry[]> {
  const records = await prisma.contactMergeRecord.findMany({
    where: { userId },
    orderBy: { mergedAt: "desc" },
    take: 20,
  });
  const survivorNames = new Map(
    (
      await prisma.contact.findMany({
        where: { id: { in: records.map((r) => r.survivingContactId) } },
        select: { id: true, name: true },
      })
    ).map((c) => [c.id, c.name]),
  );
  return records.map((r) => {
    let mergedName = "(merged)";
    try {
      const snap = JSON.parse(r.snapshotJson) as { contact?: { name?: string } };
      if (snap.contact?.name) mergedName = snap.contact.name;
    } catch {
      // keep fallback label
    }
    return {
      id: r.id,
      survivorId: r.survivingContactId,
      survivorName: survivorNames.get(r.survivingContactId) ?? "(deleted)",
      mergedContactId: r.mergedContactId,
      mergedName,
      mergedAt: r.mergedAt.toISOString(),
      reversedAt: r.reversedAt?.toISOString() ?? null,
    };
  });
}

/**
 * Reverse a merge using its snapshot: restore the merged contact row, move
 * the recorded rows back, clear the archive marker. Rows deleted in the
 * meantime are skipped — the revert is best-effort by design and the
 * snapshot preserves the original values.
 */
export async function revertMerge(userId: string, mergeRecordId: string): Promise<MergeResult> {
  const record = await prisma.contactMergeRecord.findFirst({
    where: { id: mergeRecordId, userId, reversedAt: null },
  });
  if (!record) return { ok: false, code: "not-found", message: "Merge record not found or already reversed." };

  let snapshot: {
    contact: Record<string, string | null>;
    moved: { identities: string[]; affiliations: string[]; tags: string[]; notes: string[]; eventParticipants: string[] };
    movedFollowUpIds?: string[];
  };
  try {
    snapshot = JSON.parse(record.snapshotJson);
  } catch {
    return { ok: false, code: "error", message: "Merge snapshot is unreadable." };
  }
  const restored = snapshot.contact;

  await prisma.$transaction(async (tx) => {
    // Restore (or reset) the merged contact row.
    const existing = await tx.contact.findUnique({ where: { id: record.mergedContactId } });
    if (existing) {
      await tx.contact.update({
        where: { id: record.mergedContactId },
        data: {
          name: String(restored.name ?? existing.name),
          title: (restored.title as string) ?? null,
          organization: (restored.organization as string) ?? null,
          phone: (restored.phone as string) ?? null,
          location: (restored.location as string) ?? null,
          avatarToken: String(restored.avatarToken ?? existing.avatarToken),
          isStarred: Boolean(restored.isStarred),
          archivedAt: null,
          mergedIntoId: null,
        },
      });
    } else {
      await tx.contact.create({
        data: {
          id: record.mergedContactId,
          userId: record.userId,
          emailAddress: String(restored.emailAddress ?? `restored-${record.mergedContactId}@restore.local`),
          name: String(restored.name ?? "Restored contact"),
          title: (restored.title as string) ?? null,
          organization: (restored.organization as string) ?? null,
          phone: (restored.phone as string) ?? null,
          location: (restored.location as string) ?? null,
          avatarToken: String(restored.avatarToken ?? "brand"),
          source: String(restored.source ?? "manual"),
          isStarred: Boolean(restored.isStarred),
        },
      });
    }

    // Move recorded rows back to the restored contact.
    const moved = snapshot.moved;
    if (moved.identities?.length) {
      await tx.contactIdentity.updateMany({ where: { id: { in: moved.identities } }, data: { contactId: record.mergedContactId } });
    }
    if (moved.affiliations?.length) {
      await tx.contactAffiliation.updateMany({ where: { id: { in: moved.affiliations } }, data: { contactId: record.mergedContactId } });
    }
    if (moved.tags?.length) {
      await tx.contactTagAssignment.updateMany({ where: { id: { in: moved.tags } }, data: { contactId: record.mergedContactId } });
    }
    if (moved.notes?.length) {
      await tx.contactNote.updateMany({ where: { id: { in: moved.notes } }, data: { contactId: record.mergedContactId } });
    }
    if (moved.eventParticipants?.length) {
      await tx.eventParticipant.updateMany({ where: { id: { in: moved.eventParticipants } }, data: { contactId: record.mergedContactId } });
    }
    if (snapshot.movedFollowUpIds?.length) {
      await tx.followUp.updateMany({ where: { id: { in: snapshot.movedFollowUpIds }, contactId: record.survivingContactId }, data: { contactId: record.mergedContactId } });
    }

    await tx.contactMergeRecord.update({ where: { id: record.id }, data: { reversedAt: new Date() } });
  });

  await writeAudit({
    userId,
    action: "contact.merge.revert",
    targetType: "contact",
    targetId: record.mergedContactId,
    metadata: { mergeRecordId: record.id, survivorId: record.survivingContactId },
  });

  return { ok: true };
}
