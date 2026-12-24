import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { saveDraft } from "@/lib/server/inbox/operations";
import { deleteFile } from "@/lib/server/meetings/files";
import { notifyPeople } from "@/lib/server/settings/notices";
import { publishWorkspaceEvent, recheckWorkspaceAccess } from "@/lib/server/meetings/workspace-bus";
import {
  actionDTO,
  actionInclude,
  agendaItemDTO,
  decisionDTO,
  decisionInclude,
  documentDTO,
  documentInclude,
  noteBlockDTO,
  parkingItemDTO,
  parseJson,
  pollDTO,
  pollInclude,
  questionDTO,
} from "@/lib/server/meetings/workspace-dto";
import { meetingPeople } from "@/lib/server/meetings/workspace-people";
import { applyTemplateToCanvas } from "@/lib/server/meetings/workspace-state";
import { nextTimer } from "@/lib/workspace/timer";
import type { StageState, TimerState, WorkspaceOp, WorkspacePermissions, WorkspaceWithdrawEvent } from "@/lib/workspace/protocol";

/**
 * Every lasting change to a meeting workspace goes through applyWorkspaceOp:
 * check the right, write, note it in the timeline, tell everyone who may know.
 *
 * What is broadcast carries the resulting state, so browsers apply it as is.
 * Three things never leave this file towards other people: private notes, who
 * voted for what, and anything about restricted items to viewers below their
 * level.
 */

type ErrorCode = "forbidden" | "not-found" | "conflict" | "invalid";

export type OpResult =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; code: ErrorCode; message: string; result?: Record<string, unknown> };

type Level = "open" | "internal" | "hosts";

interface OpOutcome {
  /** Answer to the caller. */
  result: Record<string, unknown>;
  /** Who else hears of it; "nobody" for private notes. */
  level: Level | "nobody";
  /** Sent to the others instead of the caller's op, result and name. */
  shared?: { op: WorkspaceOp; result: Record<string, unknown> };
  /** Take the item away from viewers who may no longer see it. */
  withdraw?: { list: WorkspaceWithdrawEvent["list"]; id: string; above: "internal" | "hosts" };
  /** Rights changed: open streams look again. */
  recheck?: boolean;
}

class OpError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public result?: Record<string, unknown>,
  ) {
    super(message);
  }
}

function allow(condition: unknown, message: string): asserts condition {
  if (!condition) throw new OpError("forbidden", message);
}
function found<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new OpError("not-found", `${what} not found.`);
  return value;
}

const levelOf = (visibility: string): Level => (visibility === "internal" ? "internal" : "open");
const docLevel = (accessLevel: string): Level => (accessLevel === "hosts" ? "hosts" : "open");

/** The level is stored, so the timeline keeps restricted items to those who may see them. */
async function note(meetingRecordId: string, me: WorkspacePermissions, kind: string, text: string, level: Level = "open") {
  const row = await prisma.meetingRoomEvent.create({
    data: { meetingRecordId, kind, actorId: me.actorId, actorName: me.actorName, text: text.slice(0, 500), detailJson: JSON.stringify({ level }) },
  });
  publishWorkspaceEvent(meetingRecordId, {
    kind: "activity",
    entry: { id: row.id, kind, actorName: row.actorName, text: row.text, createdAt: row.createdAt.toISOString() },
    ...(level === "open" ? {} : { visibility: level }),
  });
}

export async function applyWorkspaceOp(meetingRecordId: string, me: WorkspacePermissions, op: WorkspaceOp): Promise<OpResult> {
  try {
    const outcome = await runOp(meetingRecordId, me, op);
    if (outcome.withdraw) publishWorkspaceEvent(meetingRecordId, { kind: "withdraw", ...outcome.withdraw });
    if (outcome.level !== "nobody") {
      publishWorkspaceEvent(meetingRecordId, {
        kind: "op",
        actorId: outcome.shared ? "" : me.actorId,
        actorName: outcome.shared ? "" : me.actorName,
        opType: op.type,
        op: outcome.shared?.op ?? op,
        result: outcome.shared?.result ?? outcome.result,
        ...(outcome.level === "open" ? {} : { visibility: outcome.level }),
      });
    }
    if (outcome.recheck) recheckWorkspaceAccess(meetingRecordId);
    return { ok: true, result: outcome.result };
  } catch (error) {
    if (error instanceof OpError) return { ok: false, code: error.code, message: error.message, result: error.result };
    console.error("[workspace] op failed", op.type, error);
    return { ok: false, code: "invalid", message: "The change couldn't be saved. Try again." };
  }
}

/* ─── Shared checks ───────────────────────────────────────────────────────── */

/** Links may only point at things of the same meeting. */
async function checkLinks(
  meetingRecordId: string,
  links: { agendaItemId?: string | null; decisionId?: string | null; actionId?: string | null },
) {
  const where = (id: string) => ({ where: { id, meetingRecordId }, select: { id: true } });
  const [agenda, decision, action] = await Promise.all([
    links.agendaItemId ? prisma.meetingAgendaItem.findFirst(where(links.agendaItemId)) : true,
    links.decisionId ? prisma.meetingDecision.findFirst(where(links.decisionId)) : true,
    links.actionId ? prisma.meetingAction.findFirst(where(links.actionId)) : true,
  ]);
  if (!agenda || !decision || !action) throw new OpError("invalid", "The linked item isn't part of this meeting.");
}

/** Resolves a chosen owner to someone in this meeting, under their real name. */
async function resolveOwner(meetingRecordId: string, ownerId: string | null, typedName: string, visibility: string) {
  if (!ownerId) return { ownerId: null, ownerName: typedName.trim() };
  const person = (await meetingPeople(meetingRecordId)).find((item) => item.actorId === ownerId);
  if (!person) throw new OpError("invalid", "Choose someone who is part of this meeting.");
  if (person.role === "guest" && visibility === "internal") {
    throw new OpError("invalid", "A guest can't own an internal action.");
  }
  return { ownerId, ownerName: person.name };
}

/** One topic is active at a time; the one before it is finished. */
async function setActiveTopic(meetingRecordId: string, itemId: string | null) {
  await prisma.$transaction([
    prisma.meetingAgendaItem.updateMany({
      where: { meetingRecordId, status: "active", ...(itemId ? { id: { not: itemId } } : {}) },
      data: { status: "done" },
    }),
    ...(itemId ? [prisma.meetingAgendaItem.updateMany({ where: { id: itemId, meetingRecordId }, data: { status: "active" } })] : []),
    prisma.meetingWorkspace.updateMany({ where: { meetingRecordId }, data: { activeAgendaItemId: itemId } }),
  ]);
}

async function agendaResult(meetingRecordId: string) {
  const [items, workspace] = await Promise.all([
    prisma.meetingAgendaItem.findMany({ where: { meetingRecordId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
    prisma.meetingWorkspace.findUnique({ where: { meetingRecordId }, select: { activeAgendaItemId: true } }),
  ]);
  return { agenda: items.map(agendaItemDTO), activeAgendaItemId: workspace?.activeAgendaItemId ?? null };
}

/** Takes a document off the shared stage when participants can't open it any more. */
async function clearStageOf(meetingRecordId: string, docId: string): Promise<boolean> {
  const workspace = await prisma.meetingWorkspace.findUnique({ where: { meetingRecordId }, select: { stageJson: true } });
  if (parseJson<StageState | null>(workspace?.stageJson ?? "null", null)?.documentId !== docId) return false;
  await prisma.meetingWorkspace.update({ where: { meetingRecordId }, data: { stageJson: "null" } });
  return true;
}

/** The caller's own private notes, or the shared ones. */
async function noteDoc(meetingRecordId: string, visibility: "shared" | "private", me: WorkspacePermissions) {
  allow(me.canEditNotes, "You can't edit these notes.");
  allow(visibility === "shared" || !me.isGuest, "Private notes need an account.");
  const key = { meetingRecordId, visibility, ownerId: visibility === "private" ? me.actorId : null };
  const existing = await prisma.meetingNoteDoc.findFirst({ where: key, orderBy: { createdAt: "asc" } });
  if (existing) return existing;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`notes:${meetingRecordId}:${key.ownerId ?? "shared"}`}))`;
    return (await tx.meetingNoteDoc.findFirst({ where: key })) ?? (await tx.meetingNoteDoc.create({ data: { ...key, category: "meeting" } }));
  });
}

const DECIDED = ["approved", "rejected"];

async function runOp(meetingRecordId: string, me: WorkspacePermissions, op: WorkspaceOp): Promise<OpOutcome> {
  const inMeeting = (id: string) => ({ id, meetingRecordId });
  const stamp = { updatedById: me.actorId, updatedByName: me.actorName };

  switch (op.type) {
    /* ── Agenda ─────────────────────────────────────────────────────────── */
    case "agenda.add": {
      allow(me.canEditAgenda, "You can't edit this agenda.");
      const last = await prisma.meetingAgendaItem.aggregate({ where: { meetingRecordId }, _max: { position: true }, _count: true });
      if (last._count >= 100) throw new OpError("invalid", "An agenda can have 100 items.");
      const item = await prisma.meetingAgendaItem.create({
        data: {
          meetingRecordId,
          position: (last._max.position ?? -1) + 1,
          title: op.title,
          description: op.description,
          presenterName: op.presenterName,
          timeAllocationMin: op.timeAllocationMin,
          priority: op.priority,
        },
      });
      await note(meetingRecordId, me, "agenda", `added agenda item “${op.title}”`);
      return { result: { item: agendaItemDTO(item) }, level: "open" };
    }
    case "agenda.update": {
      allow(me.canEditAgenda, "You can't edit this agenda.");
      const before = found(await prisma.meetingAgendaItem.findFirst({ where: inMeeting(op.itemId) }), "Agenda item");
      const { status, ...fields } = op.patch;
      if (status === "active") allow(me.isFacilitator, "Only the facilitator can start a topic.");
      await prisma.meetingAgendaItem.update({ where: { id: before.id }, data: { ...fields, ...(status && status !== "active" ? { status } : {}) } });
      if (status && status !== before.status) {
        if (status === "active") await setActiveTopic(meetingRecordId, before.id);
        else {
          await prisma.meetingWorkspace.updateMany({ where: { meetingRecordId, activeAgendaItemId: before.id }, data: { activeAgendaItemId: null } });
        }
        const verb = { active: "started topic", done: "completed", parked: "parked", planned: "put back on the agenda" }[status];
        await note(meetingRecordId, me, "agenda", `${verb}: ${op.patch.title ?? before.title}`);
      }
      return { result: await agendaResult(meetingRecordId), level: "open" };
    }
    case "agenda.reorder": {
      allow(me.canEditAgenda, "You can't edit this agenda.");
      const current = await prisma.meetingAgendaItem.findMany({
        where: { meetingRecordId },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: { id: true },
      });
      // Someone may have added an item meanwhile: it keeps its place at the end.
      const known = new Set(current.map((item) => item.id));
      const wanted = [...new Set(op.orderedIds)].filter((id) => known.has(id));
      const order = [...wanted, ...current.map((item) => item.id).filter((id) => !wanted.includes(id))];
      await prisma.$transaction(order.map((id, position) => prisma.meetingAgendaItem.update({ where: { id }, data: { position } })));
      return { result: { orderedIds: order }, level: "open" };
    }
    case "agenda.remove": {
      allow(me.canEditAgenda, "You can't edit this agenda.");
      const item = found(
        await prisma.meetingAgendaItem.findFirst({
          where: inMeeting(op.itemId),
          include: { _count: { select: { decisions: true, actions: true, documents: true, questions: true } } },
        }),
        "Agenda item",
      );
      // Something hangs on it: park it, so the history keeps its context.
      const linked = Object.values(item._count).some((count) => count > 0);
      if (linked) await prisma.meetingAgendaItem.update({ where: { id: item.id }, data: { status: "parked" } });
      else await prisma.meetingAgendaItem.delete({ where: { id: item.id } });
      await prisma.meetingWorkspace.updateMany({ where: { meetingRecordId, activeAgendaItemId: item.id }, data: { activeAgendaItemId: null } });
      await note(meetingRecordId, me, "agenda", `${linked ? "parked" : "removed"} agenda item “${item.title}”`);
      return { result: { ...(await agendaResult(meetingRecordId)), parked: linked }, level: "open" };
    }

    /* ── Notes ──────────────────────────────────────────────────────────── */
    case "notes.blockUpsert": {
      const doc = await noteDoc(meetingRecordId, op.docVisibility, me);
      const level = op.docVisibility === "shared" ? "open" : "nobody";
      const { id, baseVersion, tempId = null, position, ...block } = op.block;
      const content = { type: block.blockType, text: block.text, checked: block.checked };
      if (id) {
        if (baseVersion === undefined) throw new OpError("invalid", "The version of the note is missing.");
        // Checked and written in one statement: of two edits based on the same
        // version exactly one wins, and the other hears about it.
        const changed = await prisma.meetingNoteBlock.updateMany({
          where: { id, docId: doc.id, version: baseVersion, deletedAt: null },
          data: { ...content, version: { increment: 1 }, ...stamp },
        });
        const now = await prisma.meetingNoteBlock.findFirst({ where: { id, docId: doc.id, deletedAt: null } });
        if (!now) throw new OpError("not-found", "Someone deleted this note.");
        if (changed.count === 0) {
          throw new OpError("conflict", `${now.updatedByName || "Someone"} changed this note at the same time.`, { block: noteBlockDTO(now) });
        }
        return { result: { docVisibility: op.docVisibility, tempId, block: noteBlockDTO(now), shiftFrom: null }, level };
      }
      const created = await prisma.$transaction(async (tx) => {
        await tx.meetingNoteBlock.updateMany({ where: { docId: doc.id, position: { gte: position } }, data: { position: { increment: 1 } } });
        return tx.meetingNoteBlock.create({ data: { docId: doc.id, position, ...content, version: 1, ...stamp } });
      });
      return { result: { docVisibility: op.docVisibility, tempId, block: noteBlockDTO(created), shiftFrom: position }, level };
    }
    case "notes.blockDelete": {
      const doc = await noteDoc(meetingRecordId, op.docVisibility, me);
      const removed = await prisma.meetingNoteBlock.updateMany({
        where: { id: op.blockId, docId: doc.id, deletedAt: null },
        data: { deletedAt: new Date(), ...stamp },
      });
      if (removed.count === 0) throw new OpError("not-found", "Note not found.");
      return { result: { docVisibility: op.docVisibility, blockId: op.blockId }, level: op.docVisibility === "shared" ? "open" : "nobody" };
    }
    case "notes.snapshot": {
      const doc = await noteDoc(meetingRecordId, op.docVisibility, me);
      await saveNotesVersion(prisma, doc.id, me, op.label);
      const snapshotCount = await prisma.meetingNoteSnapshot.count({ where: { docId: doc.id } });
      return { result: { docVisibility: op.docVisibility, snapshotCount }, level: op.docVisibility === "shared" ? "open" : "nobody" };
    }
    case "notes.restore": {
      allow(!me.isGuest, "Guests can't restore earlier versions.");
      const doc = await noteDoc(meetingRecordId, op.docVisibility, me);
      const snapshot = found(await prisma.meetingNoteSnapshot.findFirst({ where: { id: op.snapshotId, docId: doc.id } }), "Version");
      const saved = parseJson<{ type: string; text: string; checked: boolean }[]>(snapshot.blocksJson, []);
      await prisma.$transaction(async (tx) => {
        // What is there now is kept as a version too.
        await saveNotesVersion(tx, doc.id, me, "Before restoring");
        await tx.meetingNoteBlock.updateMany({ where: { docId: doc.id, deletedAt: null }, data: { deletedAt: new Date() } });
        await tx.meetingNoteBlock.createMany({
          data: saved.map((block, position) => ({
            docId: doc.id,
            position,
            type: String(block.type),
            text: String(block.text),
            checked: Boolean(block.checked),
            version: 1,
            ...stamp,
          })),
        });
      });
      const [blocks, snapshotCount] = await Promise.all([
        prisma.meetingNoteBlock.findMany({ where: { docId: doc.id, deletedAt: null }, orderBy: { position: "asc" } }),
        prisma.meetingNoteSnapshot.count({ where: { docId: doc.id } }),
      ]);
      return {
        result: { docVisibility: op.docVisibility, blocks: blocks.map(noteBlockDTO), snapshotCount },
        level: op.docVisibility === "shared" ? "open" : "nobody",
      };
    }

    /* ── Whiteboard ─────────────────────────────────────────────────────── */
    case "canvas.apply": {
      allow(me.canEditCanvas, "You can't edit this whiteboard.");
      const canvas = found(await prisma.meetingCanvas.findUnique({ where: { meetingRecordId }, select: { id: true } }), "Whiteboard");
      const rows = op.upserts.map(({ elementId, dataJson }) => {
        const data = parseJson<{ id?: unknown; version?: unknown; isDeleted?: unknown } | null>(dataJson, null);
        if (!data || data.id !== elementId || !Number.isInteger(data.version)) throw new OpError("invalid", "That drawing isn't valid.");
        return { elementId, dataJson, deleted: data.isDeleted === true };
      });
      if (op.files.length > 0) {
        const files = JSON.stringify(Object.fromEntries(op.files.map((file) => [file.fileId, file.dataUrl])));
        const stored = await prisma.$executeRaw`
          UPDATE "MeetingCanvas" SET "filesJson" = ("filesJson"::jsonb || ${files}::jsonb)::text
          WHERE "id" = ${canvas.id} AND length("filesJson") < 40000000`;
        if (stored === 0) throw new OpError("invalid", "This whiteboard has no room for more images.");
      }
      if (rows.length > 0) {
        // An element is replaced only by a newer version of itself (same rule
        // as in the browser), so everyone ends up with the same drawing
        // whatever order the changes arrive in.
        await prisma.$executeRaw`
          INSERT INTO "MeetingCanvasElement" ("id", "canvasId", "elementId", "dataJson", "version", "deletedAt", "updatedById", "updatedByName", "updatedAt")
          SELECT gen_random_uuid()::text, ${canvas.id}, r."elementId", r."dataJson", 1,
                 CASE WHEN r."deleted" THEN now() END, ${me.actorId}, ${me.actorName}, now()
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r("elementId" text, "dataJson" text, "deleted" boolean)
          ON CONFLICT ("canvasId", "elementId") DO UPDATE SET
            "dataJson" = excluded."dataJson", "version" = "MeetingCanvasElement"."version" + 1, "deletedAt" = excluded."deletedAt",
            "updatedById" = excluded."updatedById", "updatedByName" = excluded."updatedByName", "updatedAt" = now()
          WHERE (excluded."dataJson"::jsonb->>'version')::bigint > COALESCE(("MeetingCanvasElement"."dataJson"::jsonb->>'version')::bigint, 0)
             OR ((excluded."dataJson"::jsonb->>'version')::bigint = COALESCE(("MeetingCanvasElement"."dataJson"::jsonb->>'version')::bigint, 0)
                 AND COALESCE((excluded."dataJson"::jsonb->>'versionNonce')::bigint, 0) < COALESCE(("MeetingCanvasElement"."dataJson"::jsonb->>'versionNonce')::bigint, 0))`;
      }
      // The elements travel in the op itself; no need to send them twice.
      return { result: {}, level: "open" };
    }
    case "canvas.template": {
      allow(me.canUseTemplates, "Guests can't replace the whiteboard.");
      const outcome = await applyTemplateToCanvas(meetingRecordId, op.templateId, me.actorName);
      if (!outcome.applied) throw new OpError("invalid", "Unknown template.");
      await note(meetingRecordId, me, "canvas", `applied the ${op.templateId.replace(/-/g, " ")} template`);
      return { result: { templateId: op.templateId }, level: "open" };
    }
    case "canvas.snapshot": {
      allow(me.canEditCanvas, "You can't edit this whiteboard.");
      const canvas = found(await prisma.meetingCanvas.findUnique({ where: { meetingRecordId }, select: { id: true } }), "Whiteboard");
      const rows = await prisma.meetingCanvasElement.findMany({
        where: { canvasId: canvas.id, deletedAt: null },
        select: { elementId: true, dataJson: true },
      });
      await prisma.meetingCanvasSnapshot.create({ data: { canvasId: canvas.id, elementsJson: JSON.stringify(rows), savedByName: me.actorName } });
      return { result: {}, level: "nobody" };
    }

    /* ── Decisions ──────────────────────────────────────────────────────── */
    case "decision.propose": {
      allow(me.canProposeDecisions, "You can't propose decisions here.");
      await checkLinks(meetingRecordId, op);
      const visibility = me.isGuest ? "open" : op.visibility;
      const decision = await prisma.meetingDecision.create({
        data: {
          meetingRecordId,
          title: op.title,
          description: op.description,
          proposedById: me.actorId,
          proposedByName: me.actorName,
          agendaItemId: op.agendaItemId,
          ownerName: op.ownerName,
          alternatives: op.alternatives,
          rationale: op.rationale,
          requiresApproval: op.requiresApproval,
          votingMode: op.votingMode,
          anonymousVoting: op.anonymousVoting,
          visibility,
          status: op.requiresApproval ? "pending-approval" : "proposed",
        },
        include: decisionInclude,
      });
      await note(meetingRecordId, me, "decision", `proposed: ${op.title}`, levelOf(visibility));
      return { result: { decision: decisionDTO(decision) }, level: levelOf(visibility) };
    }
    case "decision.update": {
      const before = found(await prisma.meetingDecision.findFirst({ where: inMeeting(op.decisionId) }), "Decision");
      if (before.visibility === "internal" && !me.canSeeInternal) throw new OpError("not-found", "Decision not found.");
      allow(me.canApproveDecisions || before.proposedById === me.actorId, "Only the proposer or a host can edit this decision.");
      const { patch } = op;
      if (!me.canApproveDecisions) {
        allow(patch.visibility === undefined && patch.requiresApproval === undefined, "Only a host can change that.");
        allow(patch.status === undefined || patch.status === "under-discussion" || !before.requiresApproval, "This decision needs a host's approval.");
      }
      // An approval belongs to a wording. Reopening it comes first.
      const rewords = [patch.title, patch.description, patch.alternatives, patch.rationale, patch.ownerName].some((value) => value !== undefined);
      if (DECIDED.includes(before.status)) {
        allow(me.canApproveDecisions, "This decision was already made. Ask a host to reopen it.");
        if (rewords && !patch.status) throw new OpError("invalid", "Reopen this decision before changing its wording.");
      }
      await checkLinks(meetingRecordId, patch);
      const decision = await prisma.meetingDecision.update({
        where: { id: before.id },
        data: { ...patch, ...(patch.status ? { decidedAt: patch.status === "deferred" || patch.status === "superseded" ? new Date() : null } : {}) },
        include: decisionInclude,
      });
      const level = levelOf(decision.visibility);
      const fields = Object.keys(patch).filter((key) => key !== "status");
      if (patch.status && patch.status !== before.status) {
        await note(meetingRecordId, me, "decision", `${decision.title}: ${before.status.replace("-", " ")} → ${patch.status.replace("-", " ")}`, level);
      }
      if (fields.length > 0) await note(meetingRecordId, me, "decision", `edited ${fields.join(", ")} of: ${decision.title}`, level);
      return {
        result: { decision: decisionDTO(decision) },
        level,
        withdraw: level === "internal" && before.visibility !== "internal" ? { list: "decisions", id: decision.id, above: "internal" } : undefined,
      };
    }
    case "decision.approve": {
      allow(me.canApproveDecisions, "Only hosts and the facilitator can record approvals.");
      const before = found(await prisma.meetingDecision.findFirst({ where: inMeeting(op.decisionId) }), "Decision");
      const status = op.action === "approve" ? "approved" : op.action === "reject" ? "rejected" : null;
      // The record of who decided and the new status are saved together or not at all.
      const [, decision] = await prisma.$transaction([
        prisma.decisionApproval.create({
          data: { decisionId: before.id, approverId: me.actorId, approverName: me.actorName, action: op.action, note: op.note },
        }),
        prisma.meetingDecision.update({ where: { id: before.id }, data: status ? { status, decidedAt: new Date() } : {}, include: decisionInclude }),
      ]);
      const verb = status ?? "abstained on";
      await note(meetingRecordId, me, "decision", `${verb}: ${before.title}`, levelOf(before.visibility));
      return { result: { decision: decisionDTO(decision) }, level: levelOf(before.visibility) };
    }

    /* ── Actions ────────────────────────────────────────────────────────── */
    case "action.create": {
      allow(me.canCreateActions, "You can't create actions here.");
      await checkLinks(meetingRecordId, op);
      const visibility = me.isGuest ? "open" : op.visibility;
      const owner = await resolveOwner(meetingRecordId, op.ownerUserId, op.ownerName, visibility);
      const suggested = op.source === "assistant";
      const action = await prisma.meetingAction.create({
        data: {
          meetingRecordId,
          title: op.title,
          description: op.description,
          ...owner,
          creatorId: me.actorId,
          creatorName: me.actorName,
          dueAt: op.dueAt ? new Date(op.dueAt) : null,
          priority: op.priority,
          agendaItemId: op.agendaItemId,
          decisionId: op.decisionId,
          visibility,
          source: op.source,
          // A suggestion stays one until a person accepts it.
          status: !suggested && owner.ownerName ? "assigned" : "proposed",
          events: {
            create: {
              kind: "created",
              actorId: me.actorId,
              actorName: me.actorName,
              text: owner.ownerName ? `Assigned to ${owner.ownerName}` : "Created without an owner",
            },
          },
        },
        include: actionInclude,
      });
      await notifyOwner(meetingRecordId, me, action);
      await note(meetingRecordId, me, "action", owner.ownerName ? `assigned “${op.title}” to ${owner.ownerName}` : `created action “${op.title}”`, levelOf(visibility));
      return { result: { action: actionDTO(action) }, level: levelOf(visibility) };
    }
    case "action.update": {
      const before = found(await prisma.meetingAction.findFirst({ where: inMeeting(op.actionId) }), "Action");
      if (before.visibility === "internal" && !me.canSeeInternal) throw new OpError("not-found", "Action not found.");
      const mine = before.ownerId === me.actorId || before.creatorId === me.actorId;
      allow(me.canManageActions || mine, "Only the owner, its creator or a host can change this action.");
      const { ownerUserId, ownerName, dueAt, visibility, ...fields } = op.patch;
      if (visibility && visibility !== before.visibility) allow(me.canManageActions, "Only a host can change who sees this action.");
      const reassigned = ownerUserId !== undefined || ownerName !== undefined;
      const nextVisibility = visibility ?? before.visibility;
      const owner = await resolveOwner(
        meetingRecordId,
        reassigned ? (ownerUserId ?? null) : before.ownerId,
        reassigned ? (ownerName ?? "") : before.ownerName,
        nextVisibility,
      ).catch((error) => {
        // The owner may have left since; that is no reason to refuse a new due date.
        if (reassigned || nextVisibility !== before.visibility) throw error;
        return { ownerId: before.ownerId, ownerName: before.ownerName };
      });
      const changedOwner = owner.ownerId !== before.ownerId || owner.ownerName !== before.ownerName;
      const action = await prisma.meetingAction.update({
        where: { id: before.id },
        data: {
          ...fields,
          ...(dueAt !== undefined ? { dueAt: dueAt ? new Date(dueAt) : null } : {}),
          ...(visibility ? { visibility } : {}),
          ...owner,
          // A new owner hasn't accepted anything yet.
          ...(changedOwner && before.status !== "completed" ? { status: owner.ownerName ? "assigned" : "proposed" } : {}),
          events: {
            create: {
              kind: "updated",
              actorId: me.actorId,
              actorName: me.actorName,
              text: changedOwner ? `Assigned to ${owner.ownerName || "nobody"}` : `Changed ${Object.keys(op.patch).join(", ")}`,
            },
          },
        },
        include: actionInclude,
      });
      if (changedOwner) await notifyOwner(meetingRecordId, me, action);
      const level = levelOf(action.visibility);
      return {
        result: { action: actionDTO(action) },
        level,
        withdraw: level === "internal" && before.visibility !== "internal" ? { list: "actions", id: action.id, above: "internal" } : undefined,
      };
    }
    case "action.event": {
      const before = found(await prisma.meetingAction.findFirst({ where: inMeeting(op.actionId) }), "Action");
      if (before.visibility === "internal" && !me.canSeeInternal) throw new OpError("not-found", "Action not found.");
      const owner = before.ownerId === me.actorId;
      if (op.kind === "accept") {
        // Nobody accepts work for someone else. An owner without an account
        // can't answer here, so a host records it.
        allow(owner || (!before.ownerId && me.canManageActions), "Only the owner can accept this action.");
      } else if (op.kind !== "comment") {
        allow(owner || me.canManageActions, "Only the owner or a host can do that.");
      }
      const status: Record<string, Prisma.MeetingActionUpdateInput> = {
        accept: { status: "accepted" },
        block: { status: "blocked", blockedReason: op.text || "Blocked" },
        unblock: { status: "accepted", blockedReason: "" },
        complete: { status: "completed", completedAt: new Date(), completedById: me.actorId, completionNote: op.text, blockedReason: "" },
        reopen: { status: "assigned", completedAt: null, completedById: null, reopenedCount: { increment: 1 } },
      };
      const action = await prisma.meetingAction.update({
        where: { id: before.id },
        data: { ...status[op.kind], events: { create: { kind: op.kind, actorId: me.actorId, actorName: me.actorName, text: op.text } } },
        include: actionInclude,
      });
      const verb: Record<string, string> = { accept: "accepted", block: "blocked", unblock: "unblocked", complete: "completed", reopen: "reopened", progress: "updated" };
      if (verb[op.kind]) await note(meetingRecordId, me, "action", `${verb[op.kind]} “${before.title}”`, levelOf(before.visibility));
      return { result: { action: actionDTO(action) }, level: levelOf(before.visibility) };
    }

    /* ── Polls ──────────────────────────────────────────────────────────── */
    case "poll.create": {
      allow(me.canCreatePolls, "Only hosts and the facilitator can open polls.");
      const options =
        op.kind === "yesno" ? ["Yes", "No", "Abstain"].map((label) => ({ id: label.toLowerCase(), label })) : op.options;
      if (options.length < 2 || new Set(options.map((option) => option.id)).size !== options.length) {
        throw new OpError("invalid", "A poll needs at least two different options.");
      }
      await checkLinks(meetingRecordId, op);
      if (op.decisionId) {
        const linked = await prisma.meetingDecision.findFirst({ where: { id: op.decisionId, visibility: "internal" }, select: { id: true } });
        if (linked) throw new OpError("invalid", "Everyone sees a poll, so it can't be about an internal decision.");
      }
      const poll = await prisma.meetingPoll.create({
        data: {
          meetingRecordId,
          question: op.question,
          kind: op.kind,
          optionsJson: JSON.stringify(options),
          anonymous: op.anonymous,
          deadlineAt: op.deadlineAt ? new Date(op.deadlineAt) : null,
          createdById: me.actorId,
          createdByName: me.actorName,
          decisionId: op.decisionId,
        },
        include: pollInclude,
      });
      await note(meetingRecordId, me, "poll", `opened a poll: ${op.question}`);
      return { result: { poll: pollDTO(poll, null) }, level: "open" };
    }
    case "poll.vote": {
      allow(me.canVote, "You can't vote in this meeting.");
      const poll = found(await prisma.meetingPoll.findFirst({ where: inMeeting(op.pollId) }), "Poll");
      if (poll.status !== "open" || (poll.deadlineAt && poll.deadlineAt < new Date())) throw new OpError("invalid", "This poll is closed.");
      if (!parseJson<{ id: string }[]>(poll.optionsJson, []).some((option) => option.id === op.optionId)) {
        throw new OpError("invalid", "That option isn't on this poll.");
      }
      const vote = { optionId: op.optionId, createdAt: new Date() };
      await prisma.meetingPollVote.upsert({
        where: { pollId_voterKey: { pollId: poll.id, voterKey: me.actorId } },
        create: { pollId: poll.id, voterKey: me.actorId, voterName: poll.anonymous ? "" : me.actorName, ...vote },
        update: vote,
      });
      const fresh = await prisma.meetingPoll.findUniqueOrThrow({ where: { id: poll.id }, include: pollInclude });
      return {
        result: { poll: pollDTO(fresh, me.actorId) },
        level: "open",
        shared: { op: { ...op, optionId: "" }, result: { poll: pollDTO(fresh, null) } },
      };
    }
    case "poll.close": {
      allow(me.canCreatePolls, "Only hosts and the facilitator can close polls.");
      const poll = found(await prisma.meetingPoll.findFirst({ where: inMeeting(op.pollId) }), "Poll");
      const closed = await prisma.meetingPoll.update({ where: { id: poll.id }, data: { status: "closed", closedAt: new Date() }, include: pollInclude });
      await note(meetingRecordId, me, "poll", `closed the poll: ${poll.question}`);
      return { result: { poll: pollDTO(closed, null) }, level: "open" };
    }

    /* ── Questions and parking lot ──────────────────────────────────────── */
    case "question.ask": {
      allow(me.canAskQuestions, "You can't ask questions here.");
      await checkLinks(meetingRecordId, op);
      const question = await prisma.meetingQuestion.create({
        data: { meetingRecordId, text: op.text, authorId: me.actorId, authorName: me.actorName, agendaItemId: op.agendaItemId },
      });
      return { result: { question: questionDTO(question) }, level: "open" };
    }
    case "question.update": {
      const question = found(await prisma.meetingQuestion.findFirst({ where: inMeeting(op.questionId) }), "Question");
      allow(question.authorId === me.actorId || me.isFacilitator, "Only the author or the facilitator can change this question.");
      await checkLinks(meetingRecordId, op);
      const updated = await prisma.meetingQuestion.update({
        where: { id: question.id },
        data: { status: op.status, answeredAt: op.status === "answered" ? new Date() : null, agendaItemId: op.agendaItemId },
      });
      return { result: { question: questionDTO(updated) }, level: "open" };
    }
    case "parking.add": {
      allow(me.canUseParking, "You can't park topics here.");
      const item = await prisma.meetingParkingItem.create({
        data: { meetingRecordId, text: op.text, raisedById: me.actorId, raisedByName: me.actorName },
      });
      await note(meetingRecordId, me, "parking", `parked: ${op.text}`);
      return { result: { item: parkingItemDTO(item) }, level: "open" };
    }
    case "parking.update": {
      const item = found(await prisma.meetingParkingItem.findFirst({ where: inMeeting(op.itemId) }), "Topic");
      allow(item.raisedById === me.actorId || me.isFacilitator, "Only the author or the facilitator can change this topic.");
      const updated = await prisma.meetingParkingItem.update({
        where: { id: item.id },
        data: { status: op.status, convertedKind: op.convertedKind, convertedId: op.convertedId },
      });
      return { result: { item: parkingItemDTO(updated) }, level: "open" };
    }

    /* ── Documents ──────────────────────────────────────────────────────── */
    case "document.add":
      return addDocument(meetingRecordId, me, op);
    case "document.update": {
      const before = await visibleDocument(meetingRecordId, me, op.docId);
      const { patch } = op;
      allow(me.canManageDocumentAccess || before.uploadedById === me.actorId, "Only the person who added it or a host can change this document.");
      if (patch.accessLevel || patch.pinned !== undefined) allow(me.canManageDocumentAccess, "Only a host can change that.");
      await checkLinks(meetingRecordId, patch);
      const doc = await prisma.meetingDocument.update({ where: { id: before.id }, data: patch, include: documentInclude });
      const restricted = doc.accessLevel === "hosts" && before.accessLevel !== "hosts";
      const stageCleared = restricted && (await clearStageOf(meetingRecordId, doc.id));
      if (stageCleared) publishWorkspaceEvent(meetingRecordId, stageEvent(me, null));
      return {
        result: { document: documentDTO(doc) },
        level: docLevel(doc.accessLevel),
        withdraw: restricted ? { list: "documents", id: doc.id, above: "hosts" } : undefined,
      };
    }
    case "document.remove": {
      const doc = await visibleDocument(meetingRecordId, me, op.docId);
      allow(me.canManageDocumentAccess || doc.uploadedById === me.actorId, "Only the person who added it or a host can remove this document.");
      await prisma.meetingDocument.delete({ where: { id: doc.id } });
      await deleteFile("meeting-documents", doc.storageKey);
      if (await clearStageOf(meetingRecordId, doc.id)) publishWorkspaceEvent(meetingRecordId, stageEvent(me, null));
      await note(meetingRecordId, me, "document", `removed ${doc.name}`, docLevel(doc.accessLevel));
      return { result: { docId: doc.id }, level: docLevel(doc.accessLevel) };
    }
    case "document.annotate": {
      allow(me.canAddDocuments, "You can't comment on documents here.");
      const doc = await visibleDocument(meetingRecordId, me, op.docId);
      await prisma.meetingDocAnnotation.create({
        data: { documentId: doc.id, page: op.page, kind: op.kind, dataJson: op.dataJson, authorId: me.actorId, authorName: me.actorName },
      });
      const annotationCount = await prisma.meetingDocAnnotation.count({ where: { documentId: doc.id } });
      return { result: { docId: doc.id, annotationCount }, level: docLevel(doc.accessLevel) };
    }

    /* ── Facilitation ───────────────────────────────────────────────────── */
    case "facilitate.timer": {
      allow(me.isFacilitator, "Only the facilitator can run the shared timer.");
      const workspace = found(await prisma.meetingWorkspace.findUnique({ where: { meetingRecordId } }), "Workspace");
      const timer = nextTimer(parseJson<TimerState | null>(workspace.timerJson, null), op, Date.now());
      await prisma.meetingWorkspace.update({ where: { id: workspace.id }, data: { timerJson: JSON.stringify(timer) } });
      if (op.action === "start") await note(meetingRecordId, me, "timer", "started the shared timer");
      return { result: { timer }, level: "open" };
    }
    case "facilitate.setActive": {
      allow(me.isFacilitator, "Only the facilitator can steer the agenda.");
      const item = op.agendaItemId
        ? found(await prisma.meetingAgendaItem.findFirst({ where: inMeeting(op.agendaItemId) }), "Agenda item")
        : null;
      await setActiveTopic(meetingRecordId, item?.id ?? null);
      if (item) await note(meetingRecordId, me, "agenda", `started topic: ${item.title}`);
      return { result: await agendaResult(meetingRecordId), level: "open" };
    }
    case "facilitate.stage": {
      allow(me.isFacilitator, "Only the facilitator can set the shared stage.");
      if (op.stage.kind === "document") {
        const doc = await visibleDocument(meetingRecordId, me, op.stage.documentId ?? "");
        if (doc.accessLevel === "hosts") throw new OpError("invalid", "Make this document available to all participants before presenting it.");
      }
      const before = await prisma.meetingWorkspace.findUnique({ where: { meetingRecordId }, select: { stageJson: true } });
      const previous = parseJson<StageState | null>(before?.stageJson ?? "null", null);
      const stage: StageState | null =
        op.stage.kind === "none"
          ? null
          : { kind: op.stage.kind, documentId: op.stage.kind === "document" ? op.stage.documentId : null, page: op.stage.page, presenterName: me.actorName };
      await prisma.meetingWorkspace.updateMany({ where: { meetingRecordId }, data: { stageJson: JSON.stringify(stage) } });
      // Turning a page is not a new presentation.
      if (stage && (previous?.kind !== stage.kind || previous.documentId !== stage.documentId)) {
        await note(meetingRecordId, me, "stage", stage.kind === "document" ? "presented a document" : "presented the whiteboard");
      }
      return { result: { stage }, level: "open" };
    }
    case "facilitate.canvasFocus": {
      allow(me.isFacilitator, "Only the facilitator can move everyone's view.");
      return { result: { frameId: op.frameId }, level: "open" };
    }
    case "facilitate.setFacilitator": {
      allow(me.isHost, "Only hosts can hand over facilitation.");
      const person = op.userId ? (await meetingPeople(meetingRecordId)).find((item) => item.actorId === op.userId) : null;
      if (op.userId && (!person || person.role === "guest")) throw new OpError("invalid", "Choose someone with an account who is part of this meeting.");
      await prisma.meetingWorkspace.updateMany({ where: { meetingRecordId }, data: { facilitatorUserId: op.userId } });
      await note(meetingRecordId, me, "facilitation", person ? `made ${person.name} the facilitator` : "took facilitation back");
      return { result: { facilitatorUserId: op.userId, facilitatorName: person?.name ?? null }, level: "open", recheck: true };
    }

    /* ── Outcomes ───────────────────────────────────────────────────────── */
    case "outcome.review": {
      allow(me.isHost, "Only hosts can complete the meeting review.");
      const review = { summary: op.summary, reviewJson: op.reviewJson, reviewedAt: new Date() };
      const outcome = await prisma.meetingOutcome.upsert({ where: { meetingRecordId }, create: { meetingRecordId, ...review }, update: review });
      await note(meetingRecordId, me, "outcome", "completed the end-of-meeting review");
      return { result: { outcome: outcomeDTO(outcome) }, level: "open" };
    }
    case "outcome.followUp": {
      allow(me.isHost, "Only hosts can draft the follow-up.");
      return draftFollowUp(meetingRecordId, me, op.recipients);
    }

    default: {
      const missing: never = op;
      throw new OpError("invalid", `Unsupported change: ${JSON.stringify(missing).slice(0, 80)}`);
    }
  }
}

/* ─── Helpers with more than a line to them ───────────────────────────────── */

export function outcomeDTO(outcome: { summary: string; followUpStatus: string; reviewedAt: Date | null }) {
  return {
    summary: outcome.summary,
    followUpStatus: outcome.followUpStatus as "none" | "drafted" | "sent",
    reviewedAt: outcome.reviewedAt?.toISOString() ?? null,
  };
}

async function saveNotesVersion(tx: Prisma.TransactionClient, docId: string, me: WorkspacePermissions, label: string) {
  const blocks = await tx.meetingNoteBlock.findMany({
    where: { docId, deletedAt: null },
    orderBy: { position: "asc" },
    select: { type: true, text: true, checked: true },
  });
  if (blocks.length === 0) return;
  await tx.meetingNoteSnapshot.create({
    data: { docId, blocksJson: JSON.stringify(blocks), savedById: me.actorId, savedByName: me.actorName, label },
  });
}

/** A document this viewer may see; a restricted one looks like it isn't there. */
async function visibleDocument(meetingRecordId: string, me: WorkspacePermissions, id: string) {
  const doc = await prisma.meetingDocument.findFirst({ where: { id, meetingRecordId } });
  if (!doc || (doc.accessLevel === "hosts" && !me.isHost)) throw new OpError("not-found", "Document not found.");
  return doc;
}

const stageEvent = (me: WorkspacePermissions, stage: StageState | null) => ({
  kind: "op" as const,
  actorId: me.actorId,
  actorName: me.actorName,
  opType: "facilitate.stage",
  op: { type: "facilitate.stage" as const, stage: { kind: "none" as const, documentId: null, page: 1 } },
  result: { stage },
});

interface NewDocument {
  name: string;
  accessLevel: "participants" | "hosts";
  agendaItemId: string | null;
  url?: string;
  file?: { storageKey: string; mimeType: string; bytes: number };
}

async function addDocument(meetingRecordId: string, me: WorkspacePermissions, input: NewDocument): Promise<OpOutcome> {
  allow(me.canAddDocuments, "You can't add documents here.");
  if (input.accessLevel === "hosts") allow(me.canManageDocumentAccess, "Only hosts can add documents for hosts.");
  await checkLinks(meetingRecordId, { agendaItemId: input.agendaItemId });
  const doc = await prisma.meetingDocument.create({
    data: {
      meetingRecordId,
      kind: input.file ? "upload" : "link",
      name: input.name,
      url: input.url ?? "",
      storageKey: input.file?.storageKey ?? null,
      mimeType: input.file?.mimeType ?? "",
      fileSizeBytes: input.file?.bytes ?? null,
      accessLevel: input.accessLevel,
      agendaItemId: input.agendaItemId,
      uploadedById: me.actorId,
      uploaderName: me.actorName,
    },
    include: documentInclude,
  });
  await note(meetingRecordId, me, "document", `shared ${doc.name}`, docLevel(doc.accessLevel));
  return { result: { document: documentDTO(doc) }, level: docLevel(doc.accessLevel) };
}

/** Used by the upload route once the file is checked and stored. */
export async function publishUploadedDocument(
  meetingRecordId: string,
  me: WorkspacePermissions,
  input: NewDocument & { file: NonNullable<NewDocument["file"]> },
): Promise<OpResult> {
  try {
    const { result, level } = await addDocument(meetingRecordId, me, input);
    publishWorkspaceEvent(meetingRecordId, {
      kind: "op",
      actorId: me.actorId,
      actorName: me.actorName,
      opType: "document.add",
      op: { type: "document.add", kind: "link", name: input.name, url: "", accessLevel: input.accessLevel, agendaItemId: input.agendaItemId },
      result,
      ...(level === "hosts" ? { visibility: "hosts" as const } : {}),
    });
    return { ok: true, result };
  } catch (error) {
    if (error instanceof OpError) return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}

/** Tells someone with an account that they were given work. */
async function notifyOwner(meetingRecordId: string, me: WorkspacePermissions, action: { ownerId: string | null; title: string; status: string }) {
  if (!action.ownerId || action.ownerId === me.actorId || action.ownerId.startsWith("guest:") || action.status !== "assigned") return;
  // Whoever switched these off in Settings gets none.
  await notifyPeople("followUps", [
    { userId: action.ownerId, kind: "system", title: `${me.actorName} gave you an action`, body: action.title, href: `/meetings/${meetingRecordId}` },
  ]).catch(() => undefined);
}

/**
 * Writes the recap as a draft in the host's mailbox. Nothing is sent. It may
 * go to people outside, so internal decisions and actions stay out of it.
 * Without a mailbox the text comes back for copying.
 */
async function draftFollowUp(meetingRecordId: string, me: WorkspacePermissions, chosen: string[]): Promise<OpOutcome> {
  const open = { meetingRecordId, visibility: "open" };
  const [record, decisions, actions, questions, account, outcome] = await Promise.all([
    prisma.meetingRecord.findUniqueOrThrow({
      where: { id: meetingRecordId },
      include: {
        invitations: { where: { status: { not: "declined" } }, select: { email: true } },
        calendarEvent: { select: { participants: { where: { role: { not: "organizer" }, rsvp: { not: "declined" } }, select: { emailAddress: true } } } },
      },
    }),
    prisma.meetingDecision.findMany({ where: { ...open, status: { in: ["approved", "deferred"] } }, orderBy: { createdAt: "asc" } }),
    prisma.meetingAction.findMany({ where: { ...open, status: { notIn: ["cancelled", "proposed"] } }, orderBy: { createdAt: "asc" } }),
    prisma.meetingQuestion.findMany({ where: { meetingRecordId, status: "open" }, orderBy: { createdAt: "asc" } }),
    prisma.connectedAccount.findFirst({ where: { userId: me.actorId, status: { not: "disconnected" } }, select: { id: true } }),
    prisma.meetingOutcome.upsert({ where: { meetingRecordId }, create: { meetingRecordId }, update: {} }),
  ]);
  const section = (title: string, lines: string[]) => (lines.length > 0 ? `${title}\n${lines.map((line) => `• ${line}`).join("\n")}` : null);
  const text = [
    outcome.summary.trim() || null,
    section("Decisions", decisions.map((item) => `${item.title}${item.status === "deferred" ? " (deferred)" : ""}${item.outcome ? `: ${item.outcome}` : ""}`)),
    section(
      "Actions",
      actions.map((item) =>
        [item.title, item.ownerName || "no owner yet", item.dueAt ? `due ${item.dueAt.toISOString().slice(0, 10)}` : null, item.status === "completed" ? "done" : null]
          .filter(Boolean)
          .join(" · "),
      ),
    ),
    section("Open questions", questions.map((item) => item.text)),
  ]
    .filter(Boolean)
    .join("\n\n");
  if (!text) throw new OpError("invalid", "There is nothing to report yet. Add a summary, a decision or an action first.");
  const subject = `Recap: ${record.title}`;
  if (!account) return { result: { drafted: false, subject, text }, level: "nobody" };

  const to = chosen.length > 0 ? chosen : [...record.invitations.map((item) => item.email), ...(record.calendarEvent?.participants.map((item) => item.emailAddress) ?? [])];
  const draft = await saveDraft(me.actorId, { composeKind: "to", to: [...new Set(to)], subject, bodyPlain: text });
  if (!draft.ok) throw new OpError("invalid", draft.message);
  const saved = await prisma.meetingOutcome.update({ where: { id: outcome.id }, data: { followUpStatus: "drafted" } });
  await note(meetingRecordId, me, "outcome", "drafted the follow-up");
  const shared = { outcome: outcomeDTO(saved) };
  return {
    // The draft is the host's own; the others only learn that there is one.
    result: { ...shared, drafted: true, draftId: draft.data?.id ?? null },
    level: "open",
    shared: { op: { type: "outcome.followUp", recipients: [] }, result: shared },
  };
}
