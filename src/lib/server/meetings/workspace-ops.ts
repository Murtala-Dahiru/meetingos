/**
 * The workspace op engine — every durable Phase 5 mutation flows through
 * `applyWorkspaceOp`:
 *
 *   zod validation → permission check → prisma write → timeline event →
 *   SSE broadcast (with the authoritative result payload).
 *
 * Ops are idempotent-by-payload for receivers: the broadcast carries the
 * resulting entity state so every client can apply it directly. Conflict
 * detection (note blocks) rejects stale writes instead of silently losing
 * concurrent edits. Broadcast visibility is tagged ("open" | "internal" |
 * "hosts") and the SSE route enforces it per viewer — internal decisions and
 * host-only documents never reach guests.
 */

import { prisma } from "@/lib/server/db";
import { publishWorkspaceEvent } from "@/lib/server/meetings/workspace-bus";
import { applyTemplateToCanvas } from "@/lib/server/meetings/workspace-state";
import type { TimerState, WorkspaceOp, WorkspacePermissions } from "@/lib/workspace/protocol";

export type OpResult =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; code: "forbidden" | "not-found" | "conflict" | "invalid"; message: string; result?: Record<string, unknown> };

type Visibility = "open" | "internal" | "hosts";

export interface OpOutcome {
  /** Result returned to the caller AND broadcast to the room. */
  result: Record<string, unknown>;
  /** Who may receive the broadcast. */
  visibility: Visibility;
  /**
   * Private note edits are never broadcast — private means private. The
   * author's own client already has the authoritative result directly.
   */
  broadcast?: boolean;
}

export class OpError extends Error {
  constructor(
    public code: "forbidden" | "not-found" | "conflict" | "invalid",
    message: string,
  ) {
    super(message);
  }
}

function require(condition: unknown, message: string): void {
  if (!condition) throw new OpError("forbidden", message);
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function timeline(
  meetingRecordId: string,
  kind: string,
  actorName: string,
  text: string,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await prisma.meetingRoomEvent.create({
    data: {
      meetingRecordId,
      kind,
      actorName,
      text,
      detailJson: JSON.stringify(detail),
    },
  });
}

// ---------------------------------------------------------------------------
// Shared shapers (also used by the upload route)
// ---------------------------------------------------------------------------

function agendaItemDTO(item: {
  id: string;
  position: number;
  title: string;
  description: string;
  presenterName: string;
  timeAllocationMin: number | null;
  priority: string;
  status: string;
  notes: string;
}) {
  return {
    id: item.id,
    position: item.position,
    title: item.title,
    description: item.description,
    presenterName: item.presenterName,
    timeAllocationMin: item.timeAllocationMin,
    priority: item.priority,
    status: item.status,
    notes: item.notes,
    decisionCount: 0,
    actionCount: 0,
    documentCount: 0,
  };
}

function decisionDTO(decision: {
  id: string;
  title: string;
  description: string;
  proposedByName: string;
  ownerName: string;
  agendaItemId: string | null;
  alternatives: string;
  rationale: string;
  status: string;
  outcome: string;
  decidedAt: Date | null;
  votingMode: string;
  anonymousVoting: boolean;
  requiresApproval: boolean;
  visibility: string;
  createdAt: Date;
  approvals: { id: string; approverName: string; action: string; note: string; createdAt: Date }[];
}) {
  return {
    id: decision.id,
    title: decision.title,
    description: decision.description,
    proposedByName: decision.proposedByName,
    ownerName: decision.ownerName,
    agendaItemId: decision.agendaItemId,
    alternatives: decision.alternatives,
    rationale: decision.rationale,
    status: decision.status,
    outcome: decision.outcome,
    decidedAt: decision.decidedAt ? decision.decidedAt.toISOString() : null,
    votingMode: decision.votingMode,
    anonymousVoting: decision.anonymousVoting,
    requiresApproval: decision.requiresApproval,
    visibility: decision.visibility,
    approvals: decision.approvals.map((a) => ({
      id: a.id,
      approverName: a.approverName,
      action: a.action,
      note: a.note,
      createdAt: a.createdAt.toISOString(),
    })),
    actionCount: 0,
    documentCount: 0,
    createdAt: decision.createdAt.toISOString(),
  };
}

async function actionDTOById(actionId: string) {
  const action = await prisma.meetingAction.findUniqueOrThrow({
    where: { id: actionId },
    include: { events: { orderBy: { createdAt: "asc" } } },
  });
  return {
    id: action.id,
    title: action.title,
    description: action.description,
    ownerName: action.ownerName,
    ownerId: action.ownerId,
    creatorName: action.creatorName,
    dueAt: action.dueAt ? action.dueAt.toISOString() : null,
    priority: action.priority,
    status: action.status,
    blockedReason: action.blockedReason,
    completedAt: action.completedAt ? action.completedAt.toISOString() : null,
    decisionId: action.decisionId,
    agendaItemId: action.agendaItemId,
    source: action.source,
    visibility: action.visibility,
    events: action.events.map((event) => ({
      id: event.id,
      kind: event.kind,
      actorName: event.actorName,
      text: event.text,
      createdAt: event.createdAt.toISOString(),
    })),
    createdAt: action.createdAt.toISOString(),
  };
}

async function decisionDTOById(decisionId: string) {
  const decision = await prisma.meetingDecision.findUniqueOrThrow({
    where: { id: decisionId },
    include: { approvals: { orderBy: { createdAt: "asc" } } },
  });
  return decisionDTO(decision);
}

async function pollDTOById(pollId: string) {
  const poll = await prisma.meetingPoll.findUniqueOrThrow({
    where: { id: pollId },
    include: { votes: true },
  });
  const options = parseJson<{ id: string; label: string }[]>(poll.optionsJson, []);
  // `myVoteOptionId` is deliberately null in broadcast payloads — each
  // viewer's own vote is personal state they set locally when they vote.
  return {
    id: poll.id,
    question: poll.question,
    kind: poll.kind,
    options,
    anonymous: poll.anonymous,
    status: poll.status,
    deadlineAt: poll.deadlineAt ? poll.deadlineAt.toISOString() : null,
    createdByName: poll.createdByName,
    decisionId: poll.decisionId,
    results: options.map((option) => ({
      optionId: option.id,
      count: poll.votes.filter((vote) => vote.optionId === option.id).length,
    })),
    totalVotes: poll.votes.length,
    myVoteOptionId: null as string | null,
    createdAt: poll.createdAt.toISOString(),
  };
}

/** Creates a document row (shared by the link op and the upload route). */
export async function createMeetingDocument(input: {
  meetingRecordId: string;
  actor: { actorId: string; actorName: string; isHost: boolean };
  kind: "upload" | "link";
  name: string;
  url?: string;
  storageKey?: string | null;
  mimeType?: string;
  fileSizeBytes?: number | null;
  accessLevel?: "participants" | "hosts";
  agendaItemId?: string | null;
}): Promise<{ id: string }> {
  const doc = await prisma.meetingDocument.create({
    data: {
      meetingRecordId: input.meetingRecordId,
      kind: input.kind,
      name: input.name,
      url: input.url ?? "",
      storageKey: input.storageKey ?? null,
      mimeType: input.mimeType ?? "",
      fileSizeBytes: input.fileSizeBytes ?? null,
      accessLevel: input.accessLevel ?? "participants",
      uploadedById: input.actor.actorId,
      uploaderName: input.actor.actorName,
      agendaItemId: input.agendaItemId ?? null,
    },
  });
  await timeline(input.meetingRecordId, "document", input.actor.actorName, `shared ${input.name}`);
  return { id: doc.id };
}

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

export async function applyWorkspaceOp(
  meetingRecordId: string,
  permissions: WorkspacePermissions,
  op: WorkspaceOp,
): Promise<OpResult> {
  try {
    const outcome = await runOp(meetingRecordId, permissions, op);
    // Broadcast the accepted op + result to every connected participant —
    // except private note edits, which are never sent to anyone else.
    if (outcome.broadcast !== false) {
      publishWorkspaceEvent(meetingRecordId, {
        kind: "op",
        actorId: permissions.actorId,
        actorName: permissions.actorName,
        opType: op.type,
        op,
        result: outcome.result,
        ...(outcome.visibility !== "open" ? { visibility: outcome.visibility } : {}),
      });
    }
    return { ok: true, result: outcome.result };
  } catch (error) {
    if (error instanceof OpError) {
      const result: OpResult = { ok: false, code: error.code, message: error.message };
      if (error instanceof ConflictError && error.currentBlock) {
        result.result = { block: error.currentBlock };
      }
      return result;
    }
    console.error("workspace op failed", op.type, error);
    return { ok: false, code: "invalid", message: "The operation could not be applied." };
  }
}

/** Carries the authoritative current block so the client can converge. */
class ConflictError extends OpError {
  constructor(
    message: string,
    public currentBlock: Record<string, unknown> | null,
  ) {
    super("conflict", message);
  }
}

async function runOp(
  meetingRecordId: string,
  permissions: WorkspacePermissions,
  op: WorkspaceOp,
): Promise<OpOutcome> {
  const actor = { actorId: permissions.actorId, actorName: permissions.actorName };

  switch (op.type) {
    // ----------------------------------------------------------------- agenda
    case "agenda.add": {
      require(permissions.canEditAgenda, "You can't edit this agenda.");
      const count = await prisma.meetingAgendaItem.count({ where: { meetingRecordId } });
      const item = await prisma.meetingAgendaItem.create({
        data: {
          meetingRecordId,
          position: op.position ?? count,
          title: op.title,
          description: op.description,
          presenterName: op.presenterName,
          timeAllocationMin: op.timeAllocationMin,
          priority: op.priority,
        },
      });
      await timeline(meetingRecordId, "agenda", actor.actorName, `added agenda item "${op.title}"`);
      return { result: { item: agendaItemDTO(item) }, visibility: "open" };
    }

    case "agenda.update": {
      require(permissions.canEditAgenda, "You can't edit this agenda.");
      const existing = await prisma.meetingAgendaItem.findFirst({
        where: { id: op.itemId, meetingRecordId },
      });
      if (!existing) throw new OpError("not-found", "Agenda item not found.");
      const patch = op.patch;
      const item = await prisma.meetingAgendaItem.update({
        where: { id: op.itemId },
        data: {
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.description !== undefined ? { description: patch.description } : {}),
          ...(patch.presenterName !== undefined ? { presenterName: patch.presenterName } : {}),
          ...(patch.timeAllocationMin !== undefined ? { timeAllocationMin: patch.timeAllocationMin } : {}),
          ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        },
      });
      if (patch.status === "active") {
        await prisma.meetingWorkspace.updateMany({
          where: { meetingRecordId },
          data: { activeAgendaItemId: op.itemId },
        });
      }
      if (patch.status && patch.status !== existing.status) {
        await timeline(
          meetingRecordId,
          "agenda",
          actor.actorName,
          patch.status === "done"
            ? `completed agenda item "${item.title}"`
            : `moved agenda item "${item.title}" to ${patch.status}`,
        );
      }
      return { result: { item: agendaItemDTO(item) }, visibility: "open" };
    }

    case "agenda.reorder": {
      require(permissions.canEditAgenda, "You can't edit this agenda.");
      await prisma.$transaction(
        op.orderedIds.map((itemId, index) =>
          prisma.meetingAgendaItem.updateMany({
            where: { id: itemId, meetingRecordId },
            data: { position: index },
          }),
        ),
      );
      return { result: { orderedIds: op.orderedIds }, visibility: "open" };
    }

    case "agenda.remove": {
      require(permissions.canEditAgenda, "You can't edit this agenda.");
      const existing = await prisma.meetingAgendaItem.findFirst({
        where: { id: op.itemId, meetingRecordId },
      });
      if (!existing) throw new OpError("not-found", "Agenda item not found.");
      // Destructive deletes lose linked history — park the item instead of
      // dropping decisions/actions with it. Hard delete only when nothing
      // links to it.
      const [decisionCount, actionCount, documentCount] = await Promise.all([
        prisma.meetingDecision.count({ where: { agendaItemId: op.itemId } }),
        prisma.meetingAction.count({ where: { agendaItemId: op.itemId } }),
        prisma.meetingDocument.count({ where: { agendaItemId: op.itemId } }),
      ]);
      if (decisionCount + actionCount + documentCount > 0) {
        await prisma.meetingAgendaItem.update({
          where: { id: op.itemId },
          data: { status: "parked" },
        });
        return { result: { itemId: op.itemId, parked: true }, visibility: "open" };
      }
      await prisma.meetingAgendaItem.delete({ where: { id: op.itemId } });
      await prisma.meetingWorkspace.updateMany({
        where: { meetingRecordId, activeAgendaItemId: op.itemId },
        data: { activeAgendaItemId: null },
      });
      return { result: { itemId: op.itemId, parked: false }, visibility: "open" };
    }

    // ----------------------------------------------------------------- notes
    case "notes.blockUpsert": {
      require(permissions.canEditNotes, "You can't edit these notes.");
      if (op.docVisibility === "private") {
        require(!permissions.isGuest, "Private notes are for signed-in participants.");
      }
      const doc = await ensureNoteDoc(meetingRecordId, op.docVisibility, permissions);
      const block = op.block;
      const isShared = op.docVisibility === "shared";
      if (block.id) {
        const existing = await prisma.meetingNoteBlock.findFirst({
          where: { id: block.id, doc: { meetingRecordId } },
        });
        if (!existing) throw new OpError("not-found", "Note block not found.");
        if (existing.docId !== doc.id && !isShared) {
          throw new OpError("forbidden", "That note block isn't yours.");
        }
        if (block.baseVersion !== undefined && block.baseVersion !== existing.version) {
          throw new ConflictError(
            "This block was edited by someone else — their version is shown.",
            noteBlockDTO(existing),
          );
        }
        const updated = await prisma.meetingNoteBlock.update({
          where: { id: block.id },
          data: {
            position: block.position,
            type: block.blockType,
            text: block.text,
            checked: block.checked,
            version: { increment: 1 },
            updatedById: permissions.actorId,
            updatedByName: permissions.actorName,
          },
        });
        return {
          result: {
            docVisibility: op.docVisibility,
            tempId: block.tempId ?? null,
            block: noteBlockDTO(updated),
          },
          visibility: "open",
          // Private note edits are answered to their author alone.
          broadcast: isShared,
        };
      }
      const created = await prisma.meetingNoteBlock.create({
        data: {
          docId: doc.id,
          position: block.position,
          type: block.blockType,
          text: block.text,
          checked: block.checked,
          updatedById: permissions.actorId,
          updatedByName: permissions.actorName,
        },
      });
      return {
        result: {
          docVisibility: op.docVisibility,
          tempId: block.tempId ?? null,
          block: noteBlockDTO(created),
        },
        visibility: "open",
        broadcast: isShared,
      };
    }

    case "notes.blockDelete": {
      require(permissions.canEditNotes, "You can't edit these notes.");
      if (op.docVisibility === "private") {
        require(!permissions.isGuest, "Private notes are for signed-in participants.");
      }
      const existing = await prisma.meetingNoteBlock.findFirst({
        where: { id: op.blockId, doc: { meetingRecordId, visibility: op.docVisibility } },
      });
      if (!existing) throw new OpError("not-found", "Note block not found.");
      await prisma.meetingNoteBlock.update({ where: { id: op.blockId }, data: { deletedAt: new Date() } });
      return { result: { docVisibility: op.docVisibility, blockId: op.blockId }, visibility: "open" };
    }

    case "notes.snapshot": {
      require(permissions.canEditNotes, "You can't edit these notes.");
      if (op.docVisibility === "private") require(!permissions.isGuest, "Private notes are for members.");
      const doc = await ensureNoteDoc(meetingRecordId, op.docVisibility, permissions);
      const blocks = await prisma.meetingNoteBlock.findMany({
        where: { docId: doc.id, deletedAt: null },
        orderBy: { position: "asc" },
      });
      await prisma.meetingNoteSnapshot.create({
        data: {
          docId: doc.id,
          blocksJson: JSON.stringify(blocks.map((block) => ({ ...block, version: block.version }))),
          savedById: permissions.actorId,
          savedByName: permissions.actorName,
          label: op.label,
        },
      });
      const snapshotCount = await prisma.meetingNoteSnapshot.count({ where: { docId: doc.id } });
      return {
        result: { docVisibility: op.docVisibility, snapshotCount },
        visibility: "open",
        broadcast: op.docVisibility === "shared",
      };
    }

    case "notes.restore": {
      require(permissions.canEditNotes, "You can't edit these notes.");
      if (op.docVisibility === "private") require(!permissions.isGuest, "Private notes are for members.");
      const doc = await ensureNoteDoc(meetingRecordId, op.docVisibility, permissions);
      const snapshot = await prisma.meetingNoteSnapshot.findFirst({
        where: { id: op.snapshotId, docId: doc.id },
      });
      if (!snapshot) throw new OpError("not-found", "Snapshot not found.");
      const snapshotBlocks = parseJson<
        { position: number; type: string; text: string; checked: boolean }[]
      >(snapshot.blocksJson, []);
      // Soft-delete the current blocks, then recreate the snapshot content
      // with fresh ids (the originals may still exist as soft-deleted rows).
      await prisma.$transaction(async (tx) => {
        await tx.meetingNoteBlock.updateMany({
          where: { docId: doc.id, deletedAt: null },
          data: { deletedAt: new Date() },
        });
        for (const block of snapshotBlocks) {
          await tx.meetingNoteBlock.create({
            data: {
              docId: doc.id,
              position: block.position,
              type: block.type,
              text: block.text,
              checked: block.checked,
              updatedById: permissions.actorId,
              updatedByName: permissions.actorName,
            },
          });
        }
      });
      const restored = await prisma.meetingNoteBlock.findMany({
        where: { docId: doc.id, deletedAt: null },
        orderBy: { position: "asc" },
      });
      return {
        result: {
          docVisibility: op.docVisibility,
          restored: true,
          blocks: restored.map((block) => noteBlockDTO(block)),
        },
        visibility: "open",
        broadcast: op.docVisibility === "shared",
      };
    }

    // ----------------------------------------------------------------- canvas
    case "canvas.apply": {
      require(permissions.canEditCanvas, "You can't edit this canvas.");
      const canvas = await prisma.meetingCanvas.findUnique({ where: { meetingRecordId } });
      if (!canvas) throw new OpError("not-found", "Canvas not initialized.");
      if (op.files.length > 0) {
        const files = parseJson<Record<string, string>>(canvas.filesJson, {});
        for (const file of op.files) files[file.fileId] = file.dataUrl;
        await prisma.meetingCanvas.update({
          where: { id: canvas.id },
          data: { filesJson: JSON.stringify(files) },
        });
      }
      const applied: { elementId: string; version: number; deleted: boolean }[] = [];
      await prisma.$transaction(async (tx) => {
        for (const upsert of op.upserts) {
          const existing = await tx.meetingCanvasElement.findUnique({
            where: { canvasId_elementId: { canvasId: canvas.id, elementId: upsert.elementId } },
          });
          if (existing) {
            const updated = await tx.meetingCanvasElement.update({
              where: { id: existing.id },
              data: {
                dataJson: upsert.dataJson,
                version: { increment: 1 },
                deletedAt: null,
                updatedById: permissions.actorId,
                updatedByName: permissions.actorName,
              },
            });
            applied.push({ elementId: upsert.elementId, version: updated.version, deleted: false });
          } else {
            const created = await tx.meetingCanvasElement.create({
              data: {
                canvasId: canvas.id,
                elementId: upsert.elementId,
                dataJson: upsert.dataJson,
                version: 1,
                updatedById: permissions.actorId,
                updatedByName: permissions.actorName,
              },
            });
            applied.push({ elementId: upsert.elementId, version: created.version, deleted: false });
          }
        }
        for (const elementId of op.removedElementIds) {
          await tx.meetingCanvasElement.updateMany({
            where: { canvasId: canvas.id, elementId },
            data: { deletedAt: new Date() },
          });
          applied.push({ elementId, version: 0, deleted: true });
        }
        await tx.meetingCanvas.update({
          where: { id: canvas.id },
          data: { version: { increment: 1 } },
        });
      });
      return {
        result: {
          version: canvas.version + 1,
          applied,
          upserts: op.upserts,
          removedElementIds: op.removedElementIds,
          files: op.files,
        },
        visibility: "open",
      };
    }

    case "canvas.template": {
      require(permissions.canEditCanvas, "You can't edit this canvas.");
      const outcome = await applyTemplateToCanvas(meetingRecordId, op.templateId, permissions.actorName);
      if (!outcome.applied) throw new OpError("invalid", "Unknown template.");
      await timeline(
        meetingRecordId,
        "canvas",
        actor.actorName,
        `applied the ${op.templateId.replace(/-/g, " ")} template`,
      );
      return {
        result: { templateId: op.templateId, canvasReload: true, elementsCreated: outcome.elementsCreated },
        visibility: "open",
      };
    }

    case "canvas.snapshot": {
      require(permissions.canEditCanvas, "You can't edit this canvas.");
      const canvas = await prisma.meetingCanvas.findUnique({ where: { meetingRecordId } });
      if (!canvas) throw new OpError("not-found", "Canvas not initialized.");
      const rows = await prisma.meetingCanvasElement.findMany({
        where: { canvasId: canvas.id, deletedAt: null },
      });
      await prisma.meetingCanvasSnapshot.create({
        data: {
          canvasId: canvas.id,
          elementsJson: JSON.stringify(rows.map((row) => ({ elementId: row.elementId, dataJson: row.dataJson }))),
          savedByName: permissions.actorName,
        },
      });
      return { result: { snapshotTaken: true }, visibility: "open" };
    }

    // -------------------------------------------------------------- decisions
    case "decision.propose": {
      require(permissions.canProposeDecisions, "You can't propose decisions here.");
      const decision = await prisma.meetingDecision.create({
        data: {
          meetingRecordId,
          title: op.title,
          description: op.description,
          proposedById: permissions.actorId,
          proposedByName: permissions.actorName,
          agendaItemId: op.agendaItemId,
          ownerName: op.ownerName,
          alternatives: op.alternatives,
          rationale: op.rationale,
          requiresApproval: op.requiresApproval,
          votingMode: op.votingMode,
          anonymousVoting: op.anonymousVoting,
          visibility: op.visibility,
          status: op.requiresApproval ? "pending-approval" : "proposed",
        },
      });
      await timeline(meetingRecordId, "decision", actor.actorName, `proposed decision: ${op.title}`);
      return {
        result: { decision: await decisionDTOById(decision.id) },
        visibility: op.visibility === "internal" ? "internal" : "open",
      };
    }

    case "decision.update": {
      const existing = await prisma.meetingDecision.findFirst({
        where: { id: op.decisionId, meetingRecordId },
      });
      if (!existing) throw new OpError("not-found", "Decision not found.");
      if (existing.visibility === "internal") require(permissions.canSeeInternal, "Not available.");
      const mayEdit =
        permissions.canApproveDecisions || existing.proposedById === permissions.actorId;
      require(mayEdit, "Only the proposer or hosts can edit this decision.");
      const patch = op.patch;
      // Formal status transitions on approval-gated decisions are the
      // approver's call, not the editor's.
      if (patch.status && existing.requiresApproval && !permissions.canApproveDecisions) {
        throw new OpError("forbidden", "This decision needs a formal approval to change status.");
      }
      if (patch.visibility && !permissions.canApproveDecisions) {
        throw new OpError("forbidden", "Only hosts can change decision visibility.");
      }
      await prisma.meetingDecision.update({
        where: { id: op.decisionId },
        data: {
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.description !== undefined ? { description: patch.description } : {}),
          ...(patch.ownerName !== undefined ? { ownerName: patch.ownerName } : {}),
          ...(patch.agendaItemId !== undefined ? { agendaItemId: patch.agendaItemId } : {}),
          ...(patch.alternatives !== undefined ? { alternatives: patch.alternatives } : {}),
          ...(patch.rationale !== undefined ? { rationale: patch.rationale } : {}),
          ...(patch.outcome !== undefined ? { outcome: patch.outcome } : {}),
          ...(patch.requiresApproval !== undefined ? { requiresApproval: patch.requiresApproval } : {}),
          ...(patch.visibility !== undefined ? { visibility: patch.visibility } : {}),
          ...(patch.status !== undefined
            ? {
                status: patch.status,
                ...(patch.status === "approved" || patch.status === "rejected"
                  ? { decidedAt: new Date() }
                  : {}),
              }
            : {}),
        },
      });
      if (patch.status && patch.status !== existing.status) {
        await timeline(
          meetingRecordId,
          "decision",
          actor.actorName,
          `${existing.title} — status: ${patch.status}`,
        );
      }
      return {
        result: { decision: await decisionDTOById(op.decisionId) },
        visibility: (patch.visibility ?? existing.visibility) === "internal" ? "internal" : "open",
      };
    }

    case "decision.approve": {
      require(permissions.canApproveDecisions, "Only hosts and the facilitator can record approvals.");
      const decision = await prisma.meetingDecision.findFirst({
        where: { id: op.decisionId, meetingRecordId },
      });
      if (!decision) throw new OpError("not-found", "Decision not found.");
      await prisma.decisionApproval.create({
        data: {
          decisionId: op.decisionId,
          approverId: permissions.actorId,
          approverName: permissions.actorName,
          action: op.action,
          note: op.note,
        },
      });
      if (decision.requiresApproval) {
        const status =
          op.action === "approve" ? "approved" : op.action === "reject" ? "rejected" : decision.status;
        await prisma.meetingDecision.update({
          where: { id: op.decisionId },
          data: {
            status,
            decidedAt: op.action === "abstain" ? decision.decidedAt : new Date(),
          },
        });
      }
      await timeline(
        meetingRecordId,
        "decision",
        actor.actorName,
        `${op.action === "approve" ? "approved" : op.action === "reject" ? "rejected" : "abstained on"}: ${decision.title}`,
      );
      return {
        result: { decision: await decisionDTOById(op.decisionId) },
        visibility: decision.visibility === "internal" ? "internal" : "open",
      };
    }

    // ---------------------------------------------------------------- actions
    case "action.create": {
      require(permissions.canCreateActions, "You can't create actions here.");
      const action = await prisma.meetingAction.create({
        data: {
          meetingRecordId,
          title: op.title,
          description: op.description,
          ownerId: op.ownerUserId,
          ownerName: op.ownerName,
          creatorId: permissions.actorId,
          creatorName: permissions.actorName,
          dueAt: op.dueAt ? new Date(op.dueAt) : null,
          priority: op.priority,
          agendaItemId: op.agendaItemId,
          decisionId: op.decisionId,
          visibility: permissions.isGuest ? "open" : op.visibility,
          source: op.source,
          // Assistant proposals stay proposals until a human accepts them;
          // human actions with an owner start as assigned commitments.
          status:
            op.source === "assistant"
              ? "proposed"
              : op.ownerUserId || op.ownerName
                ? "assigned"
                : "proposed",
        },
      });
      await prisma.meetingActionEvent.create({
        data: {
          actionId: action.id,
          kind: "comment",
          actorId: permissions.actorId,
          actorName: permissions.actorName,
          text: op.ownerName ? `Assigned to ${op.ownerName}` : "Created without an owner yet",
        },
      });
      await timeline(
        meetingRecordId,
        "action",
        actor.actorName,
        op.ownerName ? `assigned "${op.title}" to ${op.ownerName}` : `created action "${op.title}"`,
      );
      return {
        result: { action: await actionDTOById(action.id) },
        visibility: action.visibility === "internal" ? "internal" : "open",
      };
    }

    case "action.update": {
      const existing = await prisma.meetingAction.findFirst({
        where: { id: op.actionId, meetingRecordId },
      });
      if (!existing) throw new OpError("not-found", "Action not found.");
      const isOwner = existing.ownerId && existing.ownerId === permissions.actorId;
      require(permissions.canManageActions || isOwner, "Only the owner or hosts can update this action.");
      if (op.patch.visibility && !permissions.canManageActions) {
        throw new OpError("forbidden", "Only hosts can change action visibility.");
      }
      const patch = op.patch;
      await prisma.meetingAction.update({
        where: { id: op.actionId },
        data: {
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.description !== undefined ? { description: patch.description } : {}),
          ...(patch.ownerName !== undefined ? { ownerName: patch.ownerName } : {}),
          ...(patch.ownerUserId !== undefined ? { ownerId: patch.ownerUserId } : {}),
          ...(patch.dueAt !== undefined ? { dueAt: patch.dueAt ? new Date(patch.dueAt) : null } : {}),
          ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
          ...(patch.visibility !== undefined ? { visibility: patch.visibility } : {}),
        },
      });
      return {
        result: { action: await actionDTOById(op.actionId) },
        visibility: (patch.visibility ?? existing.visibility) === "internal" ? "internal" : "open",
      };
    }

    case "action.event": {
      const action = await prisma.meetingAction.findFirst({
        where: { id: op.actionId, meetingRecordId },
      });
      if (!action) throw new OpError("not-found", "Action not found.");
      const isOwner = action.ownerId && action.ownerId === permissions.actorId;
      const isSelfOrHost = isOwner || permissions.canManageActions;
      const now = new Date();
      let statusPatch: string | null = null;
      let extra: Record<string, unknown> = {};
      switch (op.kind) {
        case "accept":
          require(isSelfOrHost, "Only the owner or a host can accept this action.");
          statusPatch = "accepted";
          break;
        case "block":
          require(isOwner, "Only the owner can mark this action blocked.");
          statusPatch = "blocked";
          extra = { blockedReason: op.text || "Blocked" };
          break;
        case "unblock":
          require(isSelfOrHost, "Only the owner or a host can unblock this action.");
          statusPatch = "assigned";
          extra = { blockedReason: "" };
          break;
        case "complete":
          require(isSelfOrHost, "Only the owner or a host can complete this action.");
          statusPatch = "completed";
          extra = { completedAt: now, completedById: permissions.actorId, completionNote: op.text };
          break;
        case "reopen":
          require(isSelfOrHost, "Only the owner or a host can reopen this action.");
          statusPatch = "assigned";
          extra = { completedAt: null, reopenedCount: { increment: 1 } };
          break;
        case "comment":
        case "progress":
          break;
      }
      const event = await prisma.meetingActionEvent.create({
        data: {
          actionId: op.actionId,
          kind: op.kind,
          actorId: permissions.actorId,
          actorName: permissions.actorName,
          text: op.text,
        },
      });
      await prisma.meetingAction.update({
        where: { id: op.actionId },
        data: statusPatch ? { status: statusPatch, ...extra } : extra,
      });
      if (op.kind !== "comment") {
        await timeline(meetingRecordId, "action", actor.actorName, `${op.kind} · ${action.title}`);
      }
      void event;
      return {
        result: { action: await actionDTOById(op.actionId) },
        visibility: action.visibility === "internal" ? "internal" : "open",
      };
    }

    // ------------------------------------------------------------------ polls
    case "poll.create": {
      require(permissions.canCreatePolls, "Only hosts and the facilitator can open polls.");
      const options =
        op.kind === "yesno"
          ? [
              { id: "yes", label: "Yes" },
              { id: "no", label: "No" },
              { id: "abstain", label: "Abstain" },
            ]
          : op.options;
      const poll = await prisma.meetingPoll.create({
        data: {
          meetingRecordId,
          question: op.question,
          kind: op.kind,
          optionsJson: JSON.stringify(options),
          anonymous: op.anonymous,
          deadlineAt: op.deadlineAt ? new Date(op.deadlineAt) : null,
          createdById: permissions.actorId,
          createdByName: permissions.actorName,
          decisionId: op.decisionId,
        },
      });
      await timeline(meetingRecordId, "poll", actor.actorName, `opened a poll: ${op.question}`);
      return { result: { poll: await pollDTOById(poll.id) }, visibility: "open" };
    }

    case "poll.vote": {
      require(permissions.canVote, "You can't vote in this meeting.");
      const poll = await prisma.meetingPoll.findFirst({ where: { id: op.pollId, meetingRecordId } });
      if (!poll) throw new OpError("not-found", "Poll not found.");
      if (poll.status !== "open") throw new OpError("invalid", "This poll is closed.");
      if (poll.deadlineAt && poll.deadlineAt < new Date()) {
        await prisma.meetingPoll.update({ where: { id: poll.id }, data: { status: "closed", closedAt: new Date() } });
        throw new OpError("invalid", "This poll's deadline has passed.");
      }
      const options = parseJson<{ id: string }[]>(poll.optionsJson, []);
      if (!options.some((option) => option.id === op.optionId)) {
        throw new OpError("invalid", "That option isn't on this poll.");
      }
      await prisma.meetingPollVote.upsert({
        where: { pollId_voterKey: { pollId: poll.id, voterKey: permissions.actorId } },
        create: {
          pollId: poll.id,
          voterKey: permissions.actorId,
          voterName: poll.anonymous ? "" : permissions.actorName,
          optionId: op.optionId,
        },
        update: { optionId: op.optionId, createdAt: new Date() },
      });
      const voted = await pollDTOById(poll.id);
      // The author learns their own vote; receivers apply aggregate results.
      return {
        result: { poll: { ...voted, myVoteOptionId: op.optionId }, votedOptionId: op.optionId },
        visibility: "open",
      };
    }

    case "poll.close": {
      require(permissions.canCreatePolls, "Only hosts and the facilitator can close polls.");
      const poll = await prisma.meetingPoll.findFirst({ where: { id: op.pollId, meetingRecordId } });
      if (!poll) throw new OpError("not-found", "Poll not found.");
      await prisma.meetingPoll.update({
        where: { id: poll.id },
        data: { status: "closed", closedAt: new Date() },
      });
      await timeline(meetingRecordId, "poll", actor.actorName, `closed the poll: ${poll.question}`);
      return { result: { poll: await pollDTOById(poll.id) }, visibility: "open" };
    }

    // -------------------------------------------------------------- questions
    case "question.ask": {
      require(permissions.canAskQuestions, "You can't ask questions here.");
      const question = await prisma.meetingQuestion.create({
        data: {
          meetingRecordId,
          text: op.text,
          authorId: permissions.actorId,
          authorName: permissions.actorName,
          agendaItemId: op.agendaItemId,
        },
      });
      return {
        result: {
          question: {
            id: question.id,
            text: question.text,
            authorName: question.authorName,
            status: question.status,
            agendaItemId: question.agendaItemId,
            upvotes: question.upvotes,
            createdAt: question.createdAt.toISOString(),
          },
        },
        visibility: "open",
      };
    }

    case "question.update": {
      const question = await prisma.meetingQuestion.findFirst({
        where: { id: op.questionId, meetingRecordId },
      });
      if (!question) throw new OpError("not-found", "Question not found.");
      const isAuthor = question.authorId === permissions.actorId;
      require(
        isAuthor || permissions.isFacilitator,
        "Only the author or the facilitator can update this question.",
      );
      await prisma.meetingQuestion.update({
        where: { id: op.questionId },
        data: {
          status: op.status,
          answeredAt: op.status === "answered" ? new Date() : null,
          ...(op.agendaItemId !== undefined ? { agendaItemId: op.agendaItemId } : {}),
        },
      });
      return { result: { questionId: op.questionId, status: op.status }, visibility: "open" };
    }

    // -------------------------------------------------------------- parking
    case "parking.add": {
      require(permissions.canUseParking, "You can't add parking lot items.");
      const item = await prisma.meetingParkingItem.create({
        data: {
          meetingRecordId,
          text: op.text,
          raisedById: permissions.actorId,
          raisedByName: permissions.actorName,
        },
      });
      await timeline(meetingRecordId, "parking", actor.actorName, "parked a topic");
      return {
        result: {
          item: {
            id: item.id,
            text: item.text,
            raisedByName: item.raisedByName,
            status: item.status,
            convertedKind: null,
            convertedId: null,
            createdAt: item.createdAt.toISOString(),
          },
        },
        visibility: "open",
      };
    }

    case "parking.update": {
      const item = await prisma.meetingParkingItem.findFirst({
        where: { id: op.itemId, meetingRecordId },
      });
      if (!item) throw new OpError("not-found", "Parking lot item not found.");
      require(
        item.raisedById === permissions.actorId || permissions.canEditAgenda,
        "Only the author or the facilitator can update this item.",
      );
      await prisma.meetingParkingItem.update({
        where: { id: op.itemId },
        data: {
          status: op.status,
          convertedKind: op.convertedKind,
          convertedId: op.convertedId,
        },
      });
      return {
        result: { itemId: op.itemId, status: op.status, convertedKind: op.convertedKind, convertedId: op.convertedId },
        visibility: "open",
      };
    }

    // ------------------------------------------------------------- documents
    case "document.add": {
      require(permissions.canAddDocuments, "You can't add documents here.");
      if (op.accessLevel === "hosts" && !permissions.canManageDocumentAccess) {
        throw new OpError("forbidden", "Only hosts can publish host-only documents.");
      }
      require(
        op.kind === "link" ? Boolean(op.url) : Boolean(op.storageKey),
        op.kind === "link" ? "A link URL is required." : "Upload the file first.",
      );
      const { id } = await createMeetingDocument({
        meetingRecordId,
        actor: { actorId: permissions.actorId, actorName: permissions.actorName, isHost: permissions.isHost },
        kind: op.kind,
        name: op.name,
        url: op.url,
        storageKey: op.storageKey,
        mimeType: op.mimeType,
        fileSizeBytes: op.fileSizeBytes,
        accessLevel: op.accessLevel,
        agendaItemId: op.agendaItemId,
      });
      const doc = await prisma.meetingDocument.findUniqueOrThrow({ where: { id } });
      return {
        result: {
          document: {
            id: doc.id,
            kind: doc.kind,
            name: doc.name,
            url: doc.url,
            mimeType: doc.mimeType,
            fileSizeBytes: doc.fileSizeBytes === null ? null : Number(doc.fileSizeBytes),
            accessLevel: doc.accessLevel,
            pinned: doc.pinned,
            uploaderName: doc.uploaderName,
            agendaItemId: doc.agendaItemId,
            decisionId: doc.decisionId,
            actionId: doc.actionId,
            annotationCount: 0,
            createdAt: doc.createdAt.toISOString(),
          },
        },
        visibility: op.accessLevel === "hosts" ? "hosts" : "open",
      };
    }

    case "document.update": {
      const doc = await prisma.meetingDocument.findFirst({ where: { id: op.docId, meetingRecordId } });
      if (!doc) throw new OpError("not-found", "Document not found.");
      const patch = op.patch;
      if (patch.accessLevel && !permissions.canManageDocumentAccess) {
        throw new OpError("forbidden", "Only hosts can change document access.");
      }
      await prisma.meetingDocument.update({
        where: { id: op.docId },
        data: {
          ...(patch.accessLevel !== undefined ? { accessLevel: patch.accessLevel } : {}),
          ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
          ...(patch.agendaItemId !== undefined ? { agendaItemId: patch.agendaItemId } : {}),
          ...(patch.decisionId !== undefined ? { decisionId: patch.decisionId } : {}),
          ...(patch.actionId !== undefined ? { actionId: patch.actionId } : {}),
        },
      });
      const updated = await prisma.meetingDocument.findUniqueOrThrow({ where: { id: op.docId } });
      return {
        result: {
          docId: op.docId,
          patch,
          document: {
            id: updated.id,
            kind: updated.kind,
            name: updated.name,
            url: updated.url,
            mimeType: updated.mimeType,
            fileSizeBytes: updated.fileSizeBytes === null ? null : Number(updated.fileSizeBytes),
            accessLevel: updated.accessLevel,
            pinned: updated.pinned,
            uploaderName: updated.uploaderName,
            agendaItemId: updated.agendaItemId,
            decisionId: updated.decisionId,
            actionId: updated.actionId,
            annotationCount: 0,
            createdAt: updated.createdAt.toISOString(),
          },
        },
        visibility: (patch.accessLevel ?? doc.accessLevel) === "hosts" ? "hosts" : "open",
      };
    }

    case "document.remove": {
      const doc = await prisma.meetingDocument.findFirst({ where: { id: op.docId, meetingRecordId } });
      if (!doc) throw new OpError("not-found", "Document not found.");
      require(
        doc.uploadedById === permissions.actorId || permissions.canManageDocumentAccess,
        "Only the uploader or hosts can remove documents.",
      );
      await prisma.meetingDocument.delete({ where: { id: op.docId } });
      return { result: { docId: op.docId }, visibility: "open" };
    }

    case "document.annotate": {
      require(permissions.canAddDocuments, "You can't annotate documents here.");
      const doc = await prisma.meetingDocument.findFirst({ where: { id: op.docId, meetingRecordId } });
      if (!doc) throw new OpError("not-found", "Document not found.");
      if (doc.accessLevel === "hosts" && !permissions.isHost && !permissions.isOrganizer) {
        throw new OpError("forbidden", "This document is host-only.");
      }
      await prisma.meetingDocAnnotation.create({
        data: {
          documentId: op.docId,
          page: op.page,
          kind: op.kind,
          dataJson: op.dataJson,
          authorId: permissions.actorId,
          authorName: permissions.actorName,
        },
      });
      const annotationCount = await prisma.meetingDocAnnotation.count({ where: { documentId: op.docId } });
      return { result: { docId: op.docId, annotationCount }, visibility: "open" };
    }

    // ----------------------------------------------------------- facilitation
    case "facilitate.timer": {
      require(permissions.isFacilitator, "Only the facilitator can run the shared timer.");
      const workspace = await prisma.meetingWorkspace.findUnique({ where: { meetingRecordId } });
      if (!workspace) throw new OpError("not-found", "Workspace not initialized.");
      const current: TimerState | null = parseJson<TimerState | null>(workspace.timerJson, null);
      let next: TimerState | null;
      const now = Date.now();
      switch (op.action) {
        case "start":
          next = {
            kind: op.kind,
            running: true,
            startedAtMs: now,
            durationMs: op.durationMs ?? 5 * 60 * 1000,
            remainingMs: null,
            agendaItemId: op.agendaItemId,
          };
          break;
        case "pause":
          next = current
            ? {
                ...current,
                running: false,
                remainingMs: current.durationMs !== null ? Math.max(0, current.durationMs - (now - (current.startedAtMs ?? now))) : null,
              }
            : null;
          break;
        case "resume":
          next = current
            ? { ...current, running: true, startedAtMs: now, remainingMs: null }
            : null;
          break;
        case "extend":
          next = current
            ? {
                ...current,
                durationMs: (current.durationMs ?? 0) + (op.durationMs ?? 5 * 60 * 1000),
              }
            : null;
          break;
        case "stop":
        default:
          next = null;
      }
      await prisma.meetingWorkspace.update({
        where: { id: workspace.id },
        data: { timerJson: JSON.stringify(next) },
      });
      if (op.action === "start") {
        await timeline(meetingRecordId, "timer", actor.actorName, "started the shared timer");
      }
      return { result: { timer: next }, visibility: "open" };
    }

    case "facilitate.setActive": {
      require(permissions.isFacilitator, "Only the facilitator can steer the agenda.");
      if (op.agendaItemId) {
        const item = await prisma.meetingAgendaItem.findFirst({
          where: { id: op.agendaItemId, meetingRecordId },
        });
        if (!item) throw new OpError("not-found", "Agenda item not found.");
        await prisma.$transaction([
          prisma.meetingAgendaItem.updateMany({
            where: { meetingRecordId, status: "active" },
            data: { status: "planned" },
          }),
          prisma.meetingAgendaItem.update({ where: { id: item.id }, data: { status: "active" } }),
          prisma.meetingWorkspace.updateMany({
            where: { meetingRecordId },
            data: { activeAgendaItemId: item.id },
          }),
        ]);
        await timeline(meetingRecordId, "agenda", actor.actorName, `started topic: ${item.title}`);
      } else {
        await prisma.meetingAgendaItem.updateMany({
          where: { meetingRecordId, status: "active" },
          data: { status: "done" },
        });
        await prisma.meetingWorkspace.updateMany({
          where: { meetingRecordId },
          data: { activeAgendaItemId: null },
        });
      }
      return { result: { activeAgendaItemId: op.agendaItemId }, visibility: "open" };
    }

    case "facilitate.stage": {
      require(permissions.isFacilitator, "Only the facilitator can set the shared stage.");
      const stage = { ...op.stage };
      await prisma.meetingWorkspace.updateMany({
        where: { meetingRecordId },
        data: { stageJson: JSON.stringify(stage) },
      });
      if (stage.kind !== "none") {
        await timeline(
          meetingRecordId,
          "stage",
          actor.actorName,
          stage.kind === "document" ? "presented a document" : "presented the whiteboard",
        );
      }
      return { result: { stage }, visibility: "open" };
    }

    case "facilitate.canvasFocus": {
      require(permissions.isFacilitator, "Only the facilitator can focus the canvas.");
      await prisma.meetingWorkspace.updateMany({
        where: { meetingRecordId },
        data: { canvasFocusFrameId: op.frameId },
      });
      return { result: { frameId: op.frameId }, visibility: "open" };
    }

    case "facilitate.setFacilitator": {
      require(permissions.isHost, "Only hosts can hand over facilitation.");
      let facilitatorName: string | null = null;
      if (op.userId) {
        const user = await prisma.user.findUnique({ where: { id: op.userId }, select: { name: true } });
        if (!user) throw new OpError("not-found", "That member isn't available.");
        facilitatorName = user.name;
      }
      await prisma.meetingWorkspace.updateMany({
        where: { meetingRecordId },
        data: { facilitatorUserId: op.userId },
      });
      await prisma.meetingAuditEvent.create({
        data: {
          action: "workspace.facilitator-changed",
          actorUserId: permissions.actorId || null,
          detailJson: JSON.stringify({ toUserId: op.userId, toName: facilitatorName }),
        },
      });
      await timeline(
        meetingRecordId,
        "facilitation",
        actor.actorName,
        op.userId ? `${facilitatorName} is now facilitating` : "facilitation returned to the host",
      );
      return { result: { facilitatorUserId: op.userId, facilitatorName }, visibility: "open" };
    }

    // --------------------------------------------------------------- outcomes
    case "outcome.review": {
      require(permissions.isHost, "Only hosts can complete the meeting review.");
      await prisma.meetingOutcome.upsert({
        where: { meetingRecordId },
        create: {
          meetingRecordId,
          summary: op.summary,
          reviewJson: op.reviewJson,
          reviewedAt: new Date(),
        },
        update: {
          summary: op.summary,
          reviewJson: op.reviewJson,
          reviewedAt: new Date(),
        },
      });
      await timeline(meetingRecordId, "outcome", actor.actorName, "completed the end-of-meeting review");
      return {
        result: { outcome: { summary: op.summary, followUpStatus: "none", reviewedAt: new Date().toISOString() } },
        visibility: "open",
      };
    }

    case "outcome.followUp": {
      require(!permissions.isGuest, "Only members can draft follow-ups.");
      // Compose the recap from the meeting's own confirmed records.
      const [record, decisions, actions, questions] = await Promise.all([
        prisma.meetingRecord.findUniqueOrThrow({ where: { id: meetingRecordId } }),
        prisma.meetingDecision.findMany({
          where: { meetingRecordId, status: { in: ["approved", "deferred"] } },
        }),
        prisma.meetingAction.findMany({ where: { meetingRecordId, status: { not: "cancelled" } } }),
        prisma.meetingQuestion.findMany({ where: { meetingRecordId, status: "open" } }),
      ]);
      const outcome = await prisma.meetingOutcome.upsert({
        where: { meetingRecordId },
        create: { meetingRecordId },
        update: {},
      });
      const lines: string[] = [
        `Recap — ${record.title}`,
        "",
        decisions.length > 0
          ? "Decisions:"
          : "Decisions: none recorded",
        ...decisions.map((d) => `• ${d.title}${d.outcome ? ` — ${d.outcome}` : ""}`),
        "",
        actions.length > 0 ? "Actions:" : "Actions: none assigned",
        ...actions.map(
          (a) => `• ${a.title}${a.ownerName ? ` (${a.ownerName}` : " (no owner"}${a.dueAt ? `, due ${a.dueAt.toISOString().slice(0, 10)}` : ""}) — ${a.status}`,
        ),
        "",
        questions.length > 0 ? "Open questions:" : "Open questions: none",
        ...questions.map((q) => `• ${q.text}`),
      ];
      const account = await prisma.connectedAccount.findFirst({
        where: { userId: permissions.actorId, provider: "dev" },
      });
      if (account) {
        const recipients = op.recipients.length > 0
          ? op.recipients
          : (
              await prisma.meetingInvitation.findMany({
                where: { meetingRecordId, status: { in: ["pending", "accepted"] } },
                select: { email: true },
              })
            ).map((invitation) => invitation.email);
        await prisma.draft.create({
          data: {
            userId: permissions.actorId,
            connectedAccountId: account.id,
            composeKind: "to",
            toAddresses: JSON.stringify(recipients),
            subject: `Recap: ${record.title}`,
            bodyPlain: (outcome.summary ? `${outcome.summary}\n\n` : "") + lines.join("\n"),
          },
        });
      }
      await prisma.meetingOutcome.update({
        where: { id: outcome.id },
        data: { followUpStatus: account ? "drafted" : "none" },
      });
      await timeline(meetingRecordId, "outcome", actor.actorName, "drafted the follow-up recap");
      return {
        result: {
          outcome: {
            summary: outcome.summary,
            followUpStatus: account ? "drafted" : "none",
            reviewedAt: outcome.reviewedAt ? outcome.reviewedAt.toISOString() : null,
          },
          drafted: Boolean(account),
        },
        visibility: "open",
      };
    }

    default: {
      // Exhaustiveness guard — a new op type without a handler fails loudly.
      const exhaustive: never = op;
      void exhaustive;
      throw new OpError("invalid", "Unsupported operation.");
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function noteBlockDTO(block: {
  id: string;
  position: number;
  type: string;
  text: string;
  checked: boolean;
  version: number;
  updatedByName: string;
}) {
  return {
    id: block.id,
    position: block.position,
    type: block.type,
    text: block.text,
    checked: block.checked,
    version: block.version,
    updatedByName: block.updatedByName,
  };
}

/** Gets (or lazily creates) the viewer's note document. */
async function ensureNoteDoc(
  meetingRecordId: string,
  visibility: "shared" | "private",
  permissions: WorkspacePermissions,
) {
  if (visibility === "shared") {
    const shared = await prisma.meetingNoteDoc.findFirst({
      where: { meetingRecordId, visibility: "shared" },
    });
    if (shared) return shared;
    return prisma.meetingNoteDoc.create({
      data: { meetingRecordId, visibility: "shared", category: "meeting" },
    });
  }
  const existing = await prisma.meetingNoteDoc.findFirst({
    where: { meetingRecordId, visibility: "private", ownerId: permissions.actorId },
  });
  if (existing) return existing;
  return prisma.meetingNoteDoc.create({
    data: {
      meetingRecordId,
      visibility: "private",
      ownerId: permissions.actorId,
      category: "meeting",
    },
  });
}
