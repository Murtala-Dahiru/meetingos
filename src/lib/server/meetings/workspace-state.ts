/**
 * Workspace state — loads the complete persistent workspace for one meeting
 * as a single client-ready snapshot, enforcing per-viewer visibility:
 *
 * - guests never see internal decisions/actions or previous occurrences,
 * - host-level documents are filtered out for non-hosts,
 * - private notes are only ever the viewer's own,
 * - poll results aggregate server-side (anonymized where configured).
 *
 * First open lazily creates the workspace scaffolding (workspace row, canvas,
 * notes docs) and migrates the Phase 3 `agendaJson` string list into
 * structured agenda items — canonical data is never duplicated, just given a
 * richer home.
 */

import { prisma } from "@/lib/server/db";
import { meetingStateOf } from "@/lib/server/meetings/authorization";
import { roomPresetById } from "@/lib/server/meetings/room-presets";
import type { WorkspacePermissions } from "@/lib/workspace/protocol";
import type {
  ActionDTO,
  AgendaItemDTO,
  DecisionDTO,
  DocumentDTO,
  NoteBlockDTO,
  NoteDocDTO,
  ParkingItemDTO,
  PollDTO,
  QuestionDTO,
  StageState,
  TimerState,
  TimelineEventDTO,
  WorkspaceState,
} from "@/lib/workspace/protocol";

// ---------------------------------------------------------------------------
// Lazy scaffolding
// ---------------------------------------------------------------------------

export async function ensureWorkspaceScaffolding(meetingRecordId: string): Promise<void> {
  const record = await prisma.meetingRecord.findUnique({
    where: { id: meetingRecordId },
    select: { id: true, agendaJson: true, meetingKind: true, origin: true },
  });
  if (!record) return;

  const existing = await prisma.meetingWorkspace.findUnique({
    where: { meetingRecordId },
    select: { id: true },
  });

  if (!existing) {
    const preset = roomPresetById(record.meetingKind);
    await prisma.meetingWorkspace.upsert({
      where: { meetingRecordId },
      create: { meetingRecordId, defaultMode: preset.defaultMode },
      update: {},
    });
  }

  // Canvas (1:1) — seeded with the preset's template on first open; the
  // host can replace it or start blank at any time.
  const canvas = await prisma.meetingCanvas.findUnique({
    where: { meetingRecordId },
    select: { id: true },
  });
  if (!canvas) {
    const preset = roomPresetById(record.meetingKind);
    if (preset.canvasTemplate === "blank") {
      await prisma.meetingCanvas.upsert({
        where: { meetingRecordId },
        create: { meetingRecordId, templateId: "blank" },
        update: {},
      });
    } else {
      const { canvasTemplateById } = await import("@/lib/workspace/canvas-templates");
      const template = canvasTemplateById(preset.canvasTemplate);
      const elements = template ? template.build() : [];
      // Nested create can't be a native upsert; a concurrent opener that won
      // the race leaves the canvas in place, so a unique violation is fine.
      await prisma.meetingCanvas.create({
        data: {
          meetingRecordId,
          templateId: preset.canvasTemplate,
          version: 1,
          elements: {
            create: elements.map((element) => ({
              elementId: element.id,
              dataJson: JSON.stringify(element),
              version: 1,
              updatedByName: "MeetingOS",
            })),
          },
        },
      }).catch((error: { code?: string }) => {
        if (error?.code !== "P2002") throw error;
      });
    }
  }

  // Notes docs: one shared doc (+ viewer private docs are created on demand).
  const sharedDoc = await prisma.meetingNoteDoc.findFirst({
    where: { meetingRecordId, visibility: "shared" },
    select: { id: true },
  });
  if (!sharedDoc) {
    const doc = await prisma.meetingNoteDoc.create({
      data: { meetingRecordId, visibility: "shared", category: "meeting" },
    });
    const existingItems = await prisma.meetingAgendaItem.count({ where: { meetingRecordId } });
    if (existingItems === 0 && record.origin !== "personal") {
      await prisma.meetingNoteBlock.create({
        data: {
          docId: doc.id,
          position: 0,
          type: "heading",
          text: "Meeting notes",
          updatedByName: "MeetingOS",
        },
      });
      await prisma.meetingNoteBlock.create({
        data: {
          docId: doc.id,
          position: 1,
          type: "paragraph",
          text: "Shared notes — everyone in this meeting can edit. Your private notes live in the Private tab.",
          updatedByName: "MeetingOS",
        },
      });
    }
  }

  // Migrate Phase 3 agenda strings into structured items (one-time).
  const itemCount = await prisma.meetingAgendaItem.count({ where: { meetingRecordId } });
  if (itemCount === 0 && record.origin !== "personal") {
    let agendaStrings: string[] = [];
    try {
      const parsed = JSON.parse(record.agendaJson || "[]");
      if (Array.isArray(parsed)) agendaStrings = parsed.map(String).slice(0, 50);
    } catch {
      agendaStrings = [];
    }
    if (agendaStrings.length > 0) {
      await prisma.meetingAgendaItem.createMany({
        data: agendaStrings.map((title, index) => ({
          meetingRecordId,
          position: index,
          title: title.slice(0, 200),
        })),
      });
    } else {
      const preset = roomPresetById(record.meetingKind);
      if (preset.agendaSeeds.length > 0) {
        await prisma.meetingAgendaItem.createMany({
          data: preset.agendaSeeds.map((title, index) => ({
            meetingRecordId,
            position: index,
            title,
          })),
        });
      }
    }
  }
}

/** Applies a canvas template by replacing all elements (snapshot first). */
export async function applyTemplateToCanvas(
  meetingRecordId: string,
  templateId: string,
  appliedByName: string,
): Promise<{ applied: boolean; elementsCreated: number }> {
  const { canvasTemplateById } = await import("@/lib/workspace/canvas-templates");
  const template = canvasTemplateById(templateId);
  const canvas = await prisma.meetingCanvas.findUnique({ where: { meetingRecordId } });
  if (!template || !canvas) return { applied: false, elementsCreated: 0 };

  const previousRows = await prisma.meetingCanvasElement.findMany({
    where: { canvasId: canvas.id, deletedAt: null },
  });
  const elements = template.build();
  await prisma.$transaction([
    // Version-recovery snapshot of whatever was on the board.
    prisma.meetingCanvasSnapshot.create({
      data: {
        canvasId: canvas.id,
        elementsJson: JSON.stringify(
          previousRows.map((row) => ({ elementId: row.elementId, dataJson: row.dataJson })),
        ),
        savedByName: appliedByName,
      },
    }),
    prisma.meetingCanvasElement.deleteMany({ where: { canvasId: canvas.id } }),
    prisma.meetingCanvasElement.createMany({
      data: elements.map((element) => ({
        canvasId: canvas.id,
        elementId: element.id,
        dataJson: JSON.stringify(element),
        version: 1,
        updatedByName: appliedByName,
      })),
    }),
    prisma.meetingCanvas.update({
      where: { id: canvas.id },
      data: { templateId, version: { increment: 1 } },
    }),
  ]);
  return { applied: true, elementsCreated: elements.length };
}

// ---------------------------------------------------------------------------
// Snapshot loading
// ---------------------------------------------------------------------------

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function loadWorkspaceState(
  meetingRecordId: string,
  permissions: WorkspacePermissions,
): Promise<WorkspaceState> {
  await ensureWorkspaceScaffolding(meetingRecordId);
  // Lazily close polls whose deadline passed.
  await prisma.meetingPoll.updateMany({
    where: { meetingRecordId, status: "open", deadlineAt: { lt: new Date() } },
    data: { status: "closed", closedAt: new Date() },
  });

  const record = await prisma.meetingRecord.findUniqueOrThrow({
    where: { id: meetingRecordId },
    include: {
      user: { select: { name: true } },
      series: { select: { id: true, title: true } },
      room: {
        select: {
          status: true,
          endedAt: true,
          expiresAt: true,
          participants: {
            where: { removedAt: null },
            orderBy: { joinedAt: "asc" },
            select: { id: true, userId: true, name: true, role: true },
          },
        },
      },
      workspace: true,
      agendaItems: {
        orderBy: { position: "asc" },
        include: {
          _count: { select: { decisions: true, actions: true, documents: true } },
        },
      },
      documents: {
        orderBy: [{ pinned: "desc" }, { createdAt: "desc" }],
        include: { _count: { select: { annotations: true } } },
      },
      canvas: { select: { version: true, templateId: true } },
      noteDocs: {
        where: permissions.isGuest
          ? { visibility: "shared" }
          : {
              OR: [{ visibility: "shared" }, { ownerId: permissions.actorId }],
            },
        include: {
          blocks: { where: { deletedAt: null }, orderBy: { position: "asc" } },
          _count: { select: { snapshots: true } },
        },
      },
      decisions: {
        orderBy: { createdAt: "asc" },
        include: {
          approvals: { orderBy: { createdAt: "asc" } },
          _count: { select: { actions: true, documents: true } },
        },
      },
      actions: {
        orderBy: { createdAt: "asc" },
        include: { events: { orderBy: { createdAt: "asc" } } },
      },
      polls: {
        orderBy: { createdAt: "desc" },
        include: { votes: true },
      },
      questions: { orderBy: { createdAt: "asc" } },
      parkingItems: { orderBy: { createdAt: "asc" } },
      roomEvents: { orderBy: { createdAt: "desc" }, take: 60 },
      outcome: true,
    },
  });

  const isHostLevel = permissions.isHost || permissions.isOrganizer;

  const agenda: AgendaItemDTO[] = record.agendaItems.map((item) => ({
    id: item.id,
    position: item.position,
    title: item.title,
    description: item.description,
    presenterName: item.presenterName,
    timeAllocationMin: item.timeAllocationMin,
    priority: item.priority as AgendaItemDTO["priority"],
    status: item.status as AgendaItemDTO["status"],
    notes: item.notes,
    decisionCount: item._count.decisions,
    actionCount: item._count.actions,
    documentCount: item._count.documents,
  }));

  function noteDocDTO(
    doc: (typeof record.noteDocs)[number] | undefined,
    visibility: "shared" | "private",
  ): NoteDocDTO {
    if (!doc) {
      return { id: "", visibility, category: "meeting", blocks: [], snapshotCount: 0 };
    }
    const blocks: NoteBlockDTO[] = doc.blocks.map((block) => ({
      id: block.id,
      position: block.position,
      type: block.type as NoteBlockDTO["type"],
      text: block.text,
      checked: block.checked,
      version: block.version,
      updatedByName: block.updatedByName,
    }));
    return {
      id: doc.id,
      visibility: doc.visibility as "shared" | "private",
      category: doc.category,
      blocks,
      snapshotCount: doc._count.snapshots,
    };
  }

  const documents: DocumentDTO[] = record.documents
    .filter((doc) => doc.accessLevel !== "hosts" || isHostLevel)
    .map((doc) => ({
      id: doc.id,
      kind: doc.kind as DocumentDTO["kind"],
      name: doc.name,
      url: doc.url,
      mimeType: doc.mimeType,
      fileSizeBytes: doc.fileSizeBytes === null ? null : Number(doc.fileSizeBytes),
      accessLevel: doc.accessLevel as DocumentDTO["accessLevel"],
      pinned: doc.pinned,
      uploaderName: doc.uploaderName,
      agendaItemId: doc.agendaItemId,
      decisionId: doc.decisionId,
      actionId: doc.actionId,
      annotationCount: doc._count.annotations,
      createdAt: doc.createdAt.toISOString(),
    }));

  const decisions: DecisionDTO[] = record.decisions
    .filter((decision) => decision.visibility !== "internal" || permissions.canSeeInternal)
    .map((decision) => ({
      id: decision.id,
      title: decision.title,
      description: decision.description,
      proposedByName: decision.proposedByName,
      ownerName: decision.ownerName,
      agendaItemId: decision.agendaItemId,
      alternatives: decision.alternatives,
      rationale: decision.rationale,
      status: decision.status as DecisionDTO["status"],
      outcome: decision.outcome,
      decidedAt: decision.decidedAt ? decision.decidedAt.toISOString() : null,
      votingMode: decision.votingMode as DecisionDTO["votingMode"],
      anonymousVoting: decision.anonymousVoting,
      requiresApproval: decision.requiresApproval,
      visibility: decision.visibility as DecisionDTO["visibility"],
      approvals: decision.approvals.map((approval) => ({
        id: approval.id,
        approverName: approval.approverName,
        action: approval.action,
        note: approval.note,
        createdAt: approval.createdAt.toISOString(),
      })),
      actionCount: decision._count.actions,
      documentCount: decision._count.documents,
      createdAt: decision.createdAt.toISOString(),
    }));

  const actions: ActionDTO[] = record.actions
    .filter((action) => action.visibility !== "internal" || permissions.canSeeInternal)
    .map((action) => ({
      id: action.id,
      title: action.title,
      description: action.description,
      ownerName: action.ownerName,
      ownerId: action.ownerId,
      creatorName: action.creatorName,
      dueAt: action.dueAt ? action.dueAt.toISOString() : null,
      priority: action.priority as ActionDTO["priority"],
      status: action.status as ActionDTO["status"],
      blockedReason: action.blockedReason,
      completedAt: action.completedAt ? action.completedAt.toISOString() : null,
      decisionId: action.decisionId,
      agendaItemId: action.agendaItemId,
      source: action.source as ActionDTO["source"],
      visibility: action.visibility as ActionDTO["visibility"],
      events: action.events.map((event) => ({
        id: event.id,
        kind: event.kind,
        actorName: event.actorName,
        text: event.text,
        createdAt: event.createdAt.toISOString(),
      })),
      createdAt: action.createdAt.toISOString(),
    }));

  const polls: PollDTO[] = record.polls.map((poll) => {
    const options = parseJson<{ id: string; label: string }[]>(poll.optionsJson, []);
    const myVote = poll.votes.find((vote) => vote.voterKey === permissions.actorId);
    const results = options.map((option) => ({
      optionId: option.id,
      count: poll.votes.filter((vote) => vote.optionId === option.id).length,
    }));
    return {
      id: poll.id,
      question: poll.question,
      kind: poll.kind as PollDTO["kind"],
      options,
      anonymous: poll.anonymous,
      status: poll.status as PollDTO["status"],
      deadlineAt: poll.deadlineAt ? poll.deadlineAt.toISOString() : null,
      createdByName: poll.createdByName,
      decisionId: poll.decisionId,
      results,
      totalVotes: poll.votes.length,
      myVoteOptionId: myVote ? myVote.optionId : null,
      createdAt: poll.createdAt.toISOString(),
    };
  });

  const questions: QuestionDTO[] = record.questions.map((question) => ({
    id: question.id,
    text: question.text,
    authorName: question.authorName,
    status: question.status as QuestionDTO["status"],
    agendaItemId: question.agendaItemId,
    upvotes: question.upvotes,
    createdAt: question.createdAt.toISOString(),
  }));

  const parking: ParkingItemDTO[] = record.parkingItems.map((item) => ({
    id: item.id,
    text: item.text,
    raisedByName: item.raisedByName,
    status: item.status as ParkingItemDTO["status"],
    convertedKind: item.convertedKind,
    convertedId: item.convertedId,
    createdAt: item.createdAt.toISOString(),
  }));

  const timeline: TimelineEventDTO[] = record.roomEvents.map((event) => ({
    id: event.id,
    kind: event.kind,
    actorName: event.actorName,
    text: event.text,
    createdAt: event.createdAt.toISOString(),
  }));

  const workspaceRow = record.workspace;
  const timer: TimerState | null = workspaceRow ? parseJson<TimerState | null>(workspaceRow.timerJson, null) : null;
  const stage: StageState | null = workspaceRow ? parseJson<StageState | null>(workspaceRow.stageJson, null) : null;
  let facilitatorName: string | null = null;
  if (workspaceRow?.facilitatorUserId) {
    const facilitator = await prisma.user.findUnique({
      where: { id: workspaceRow.facilitatorUserId },
      select: { name: true },
    });
    facilitatorName = facilitator?.name ?? null;
  }

  return {
    meeting: {
      id: record.id,
      title: record.title,
      purpose: record.purpose,
      status: record.status,
      meetingKind: record.meetingKind,
      origin: record.origin,
      scheduledStartUtc: record.scheduledStartUtc ? record.scheduledStartUtc.toISOString() : null,
      organizerName: record.user.name,
      seriesId: record.seriesId,
      seriesTitle: record.series ? record.series.title : null,
      occurrenceIndex: record.occurrenceIndex,
      state: meetingStateOf({
        status: record.status,
        scheduledStartUtc: record.scheduledStartUtc,
        room: record.room
          ? {
              status: record.room.status,
              endedAt: record.room.endedAt,
              expiresAt: record.room.expiresAt,
            }
          : null,
      }),
    },
    workspace: {
      defaultMode: (workspaceRow?.defaultMode as WorkspaceState["workspace"]["defaultMode"]) ?? "conversation",
      activeAgendaItemId: workspaceRow?.activeAgendaItemId ?? null,
      timer,
      facilitatorName,
      stage,
    },
    permissions,
    participants: (record.room?.participants ?? []).map((participant) => ({
      participantId: participant.id,
      userId: participant.userId,
      name: participant.name,
      role: participant.role,
    })),
    agenda,
    notes: {
      shared: noteDocDTO(
        record.noteDocs.find((doc) => doc.visibility === "shared"),
        "shared",
      ),
      private: noteDocDTO(
        record.noteDocs.find((doc) => doc.visibility === "private"),
        "private",
      ),
    },
    documents,
    canvas: record.canvas
      ? { version: record.canvas.version, templateId: record.canvas.templateId }
      : { version: 0, templateId: "blank" },
    decisions,
    actions,
    polls,
    questions,
    parking,
    timeline,
    outcome: record.outcome
      ? {
          summary: record.outcome.summary,
          followUpStatus: record.outcome.followUpStatus as "none" | "drafted" | "sent",
          reviewedAt: record.outcome.reviewedAt ? record.outcome.reviewedAt.toISOString() : null,
        }
      : null,
  };
}
