import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { meetingStateOf } from "@/lib/server/meetings/authorization";
import { roomPresetById } from "@/lib/server/meetings/room-presets";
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
import { canvasTemplateById } from "@/lib/workspace/canvas-templates";
import type { NoteDocDTO, StageState, TimerState, WorkspacePermissions, WorkspaceState } from "@/lib/workspace/protocol";

/**
 * Loads a meeting's workspace for one viewer.
 *
 *   guests       no internal decisions or actions, nothing about them in the timeline
 *   non-hosts    no documents meant for hosts
 *   everyone     only their own private notes, and only totals of a poll
 *
 * The first person to open it sets it up from the meeting's preset and the
 * agenda written when it was planned.
 */

export async function ensureWorkspaceScaffolding(meetingRecordId: string): Promise<void> {
  const setUp = { workspace: { select: { id: true } } } as const;
  const known = await prisma.meetingRecord.findUnique({ where: { id: meetingRecordId }, select: setUp });
  if (!known || known.workspace) return;
  await prisma.$transaction(
    async (tx) => {
      // Two people opening it together must not set it up twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"workspace:" + meetingRecordId}))`;
      const record = await tx.meetingRecord.findUniqueOrThrow({
        where: { id: meetingRecordId },
        select: { agendaJson: true, meetingKind: true, origin: true, ...setUp, canvas: { select: { id: true } }, _count: { select: { agendaItems: true, noteDocs: { where: { visibility: "shared" } } } } },
      });
      if (record.workspace) return;
      const preset = roomPresetById(record.meetingKind);
      const planned = parseJson<unknown>(record.agendaJson, []);
      const topics = Array.isArray(planned) && planned.length > 0 ? planned.map(String) : record.origin === "personal" ? [] : preset.agendaSeeds;
      if (record._count.agendaItems === 0 && topics.length > 0) {
        await tx.meetingAgendaItem.createMany({
          data: topics.slice(0, 50).map((title, position) => ({ meetingRecordId, position, title: title.slice(0, 200) })),
        });
      }
      if (record._count.noteDocs === 0) await tx.meetingNoteDoc.create({ data: { meetingRecordId, visibility: "shared", category: "meeting" } });
      if (!record.canvas) {
        const elements = canvasTemplateById(preset.canvasTemplate)?.build() ?? [];
        await tx.meetingCanvas.create({
          data: { meetingRecordId, templateId: preset.canvasTemplate, version: 1, elements: { createMany: { data: elements.map(elementRow) } } },
        });
      }
      await tx.meetingWorkspace.create({ data: { meetingRecordId, defaultMode: preset.defaultMode } });
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
}

const elementRow = (element: { id: string }) => ({ elementId: element.id, dataJson: JSON.stringify(element), version: 1, updatedByName: "MeetingOS" });

/** Applies a canvas template by replacing all elements (snapshot first). */
export async function applyTemplateToCanvas(
  meetingRecordId: string,
  templateId: string,
  appliedByName: string,
): Promise<{ applied: boolean; elementsCreated: number }> {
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

const recordInclude = {
  user: { select: { name: true } },
  series: { select: { title: true } },
  room: { select: { status: true, endedAt: true, expiresAt: true } },
} satisfies Prisma.MeetingRecordInclude;

/** Everything in the workspace, read side by side: as one nested read, each list would wait for the one before it. */
async function readRecord(meetingRecordId: string) {
  const where = { meetingRecordId };
  const [record, workspace, agendaItems, documents, canvas, decisions, actions, polls, questions, parkingItems, roomEvents, outcome] = await Promise.all([
    prisma.meetingRecord.findUniqueOrThrow({ where: { id: meetingRecordId }, include: recordInclude }),
    prisma.meetingWorkspace.findUnique({ where }),
    prisma.meetingAgendaItem.findMany({ where, orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
    prisma.meetingDocument.findMany({ where, orderBy: [{ pinned: "desc" }, { createdAt: "desc" }], include: documentInclude }),
    prisma.meetingCanvas.findUnique({ where, select: { version: true, templateId: true } }),
    prisma.meetingDecision.findMany({ where, orderBy: { createdAt: "asc" }, include: decisionInclude }),
    prisma.meetingAction.findMany({ where, orderBy: { createdAt: "asc" }, include: actionInclude }),
    prisma.meetingPoll.findMany({ where, orderBy: { createdAt: "desc" }, include: pollInclude }),
    prisma.meetingQuestion.findMany({ where, orderBy: { createdAt: "asc" } }),
    prisma.meetingParkingItem.findMany({ where, orderBy: { createdAt: "asc" } }),
    prisma.meetingRoomEvent.findMany({ where, orderBy: { createdAt: "desc" }, take: 80 }),
    prisma.meetingOutcome.findUnique({ where }),
  ]);
  return { ...record, workspace, agendaItems, documents, canvas, decisions, actions, polls, questions, parkingItems, roomEvents, outcome };
}

/** Whether a stored timeline entry may be shown. Older ones of restricted kinds carry no level. */
export function timelineVisible(event: { kind: string; detailJson: string }, me: Pick<WorkspacePermissions, "canSeeInternal" | "isHost">): boolean {
  const level = parseJson<{ level?: string }>(event.detailJson, {}).level;
  if (level === "open") return true;
  if (level === "hosts") return me.isHost;
  if (level === "internal") return me.canSeeInternal;
  return event.kind === "document" ? me.isHost : me.canSeeInternal || !["decision", "action"].includes(event.kind);
}

const readWorkspace = (meetingRecordId: string, permissions: WorkspacePermissions) =>
  Promise.all([
    readRecord(meetingRecordId),
    prisma.meetingNoteDoc.findMany({
      where: {
        meetingRecordId,
        OR: [{ visibility: "shared" }, ...(permissions.isGuest ? [] : [{ visibility: "private", ownerId: permissions.actorId }])],
      },
      orderBy: { createdAt: "asc" },
      include: { blocks: { where: { deletedAt: null }, orderBy: { position: "asc" } }, _count: { select: { snapshots: true } } },
    }),
    meetingPeople(meetingRecordId),
  ]);

export async function loadWorkspaceState(meetingRecordId: string, permissions: WorkspacePermissions): Promise<WorkspaceState> {
  // Setting it up and closing a poll are rare, so they are looked for in what was read, not asked for first each time.
  let read = await readWorkspace(meetingRecordId, permissions);
  const now = new Date();
  const overdue = read[0].polls.some((poll) => poll.status === "open" && poll.deadlineAt && poll.deadlineAt < now);
  if (!read[0].workspace || overdue) {
    await ensureWorkspaceScaffolding(meetingRecordId);
    if (overdue) await prisma.meetingPoll.updateMany({ where: { meetingRecordId, status: "open", deadlineAt: { lt: now } }, data: { status: "closed", closedAt: now } });
    read = await readWorkspace(meetingRecordId, permissions);
  }
  const [record, noteDocs, people] = read;
  const notes = (visibility: "shared" | "private"): NoteDocDTO => {
    const doc = noteDocs.find((item) => item.visibility === visibility);
    return {
      id: doc?.id ?? "",
      visibility,
      category: doc?.category ?? "meeting",
      blocks: doc?.blocks.map(noteBlockDTO) ?? [],
      snapshotCount: doc?._count.snapshots ?? 0,
    };
  };
  const { workspace, room } = record;
  const mayRead = (item: { visibility: string }) => item.visibility !== "internal" || permissions.canSeeInternal;
  return {
    meeting: {
      id: record.id,
      title: record.title,
      purpose: record.purpose,
      status: record.status,
      meetingKind: record.meetingKind,
      origin: record.origin,
      scheduledStartUtc: record.scheduledStartUtc?.toISOString() ?? null,
      organizerName: record.user.name,
      seriesId: record.seriesId,
      seriesTitle: record.series?.title ?? null,
      occurrenceIndex: record.occurrenceIndex,
      state: meetingStateOf({ status: record.status, scheduledStartUtc: record.scheduledStartUtc, room }),
    },
    workspace: {
      defaultMode: (workspace?.defaultMode as WorkspaceState["workspace"]["defaultMode"] | undefined) ?? "conversation",
      activeAgendaItemId: workspace?.activeAgendaItemId ?? null,
      timer: parseJson<TimerState | null>(workspace?.timerJson ?? "null", null),
      facilitatorUserId: workspace?.facilitatorUserId ?? null,
      facilitatorName: people.find((person) => person.actorId === workspace?.facilitatorUserId)?.name ?? null,
      stage: parseJson<StageState | null>(workspace?.stageJson ?? "null", null),
    },
    permissions,
    // A guest sees who is in the room, not everyone who was invited.
    people: permissions.isGuest ? people.filter((person) => person.role !== "invited") : people,
    agenda: record.agendaItems.map(agendaItemDTO),
    notes: { shared: notes("shared"), private: permissions.isGuest ? null : notes("private") },
    documents: record.documents.filter((doc) => doc.accessLevel !== "hosts" || permissions.isHost).map(documentDTO),
    canvas: record.canvas ?? { version: 0, templateId: "blank" },
    decisions: record.decisions.filter(mayRead).map(decisionDTO),
    actions: record.actions.filter(mayRead).map(actionDTO),
    polls: record.polls.map((poll) => pollDTO(poll, permissions.actorId)),
    questions: record.questions.map(questionDTO),
    parking: record.parkingItems.map(parkingItemDTO),
    timeline: record.roomEvents
      .filter((event) => timelineVisible(event, permissions))
      .map((event) => ({ id: event.id, kind: event.kind, actorName: event.actorName, text: event.text, createdAt: event.createdAt.toISOString() })),
    outcome: record.outcome
      ? {
          summary: record.outcome.summary,
          followUpStatus: record.outcome.followUpStatus as "none" | "drafted" | "sent",
          reviewedAt: record.outcome.reviewedAt?.toISOString() ?? null,
        }
      : null,
  };
}
