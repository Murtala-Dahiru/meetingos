import type { Prisma } from "@prisma/client";
import type {
  ActionDTO,
  AgendaItemDTO,
  DecisionDTO,
  DocumentDTO,
  NoteBlockDTO,
  ParkingItemDTO,
  PollDTO,
  QuestionDTO,
} from "@/lib/workspace/protocol";

/** Database rows as the workspace sees them; used for the first load and for changes alike. */

export const decisionInclude = { approvals: { orderBy: { createdAt: "asc" } } } satisfies Prisma.MeetingDecisionInclude;
export const actionInclude = { events: { orderBy: { createdAt: "asc" } } } satisfies Prisma.MeetingActionInclude;
export const pollInclude = { votes: true } satisfies Prisma.MeetingPollInclude;
export const documentInclude = { _count: { select: { annotations: true } } } satisfies Prisma.MeetingDocumentInclude;

const iso = (date: Date | null) => date?.toISOString() ?? null;

export function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** The counts are filled in by the browser from what this viewer can see. */
export function agendaItemDTO(item: Prisma.MeetingAgendaItemGetPayload<object>): AgendaItemDTO {
  return {
    id: item.id,
    position: item.position,
    title: item.title,
    description: item.description,
    presenterName: item.presenterName,
    timeAllocationMin: item.timeAllocationMin,
    priority: item.priority as AgendaItemDTO["priority"],
    status: item.status as AgendaItemDTO["status"],
    notes: item.notes,
    decisionCount: 0,
    actionCount: 0,
    documentCount: 0,
  };
}

export function decisionDTO(decision: Prisma.MeetingDecisionGetPayload<{ include: typeof decisionInclude }>): DecisionDTO {
  return {
    id: decision.id,
    title: decision.title,
    description: decision.description,
    proposedById: decision.proposedById,
    proposedByName: decision.proposedByName,
    ownerName: decision.ownerName,
    agendaItemId: decision.agendaItemId,
    alternatives: decision.alternatives,
    rationale: decision.rationale,
    status: decision.status as DecisionDTO["status"],
    outcome: decision.outcome,
    decidedAt: iso(decision.decidedAt),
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
    actionCount: 0,
    documentCount: 0,
    createdAt: decision.createdAt.toISOString(),
  };
}

export function actionDTO(action: Prisma.MeetingActionGetPayload<{ include: typeof actionInclude }>): ActionDTO {
  return {
    id: action.id,
    title: action.title,
    description: action.description,
    ownerName: action.ownerName,
    ownerId: action.ownerId,
    creatorId: action.creatorId,
    creatorName: action.creatorName,
    dueAt: iso(action.dueAt),
    priority: action.priority as ActionDTO["priority"],
    status: action.status as ActionDTO["status"],
    blockedReason: action.blockedReason,
    completedAt: iso(action.completedAt),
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
  };
}

/** Totals for everyone; which option was chosen only for the voter. */
export function pollDTO(poll: Prisma.MeetingPollGetPayload<{ include: typeof pollInclude }>, voterKey: string | null): PollDTO {
  const options = parseJson<PollDTO["options"]>(poll.optionsJson, []);
  return {
    id: poll.id,
    question: poll.question,
    kind: poll.kind as PollDTO["kind"],
    options,
    anonymous: poll.anonymous,
    status: poll.status as PollDTO["status"],
    deadlineAt: iso(poll.deadlineAt),
    createdByName: poll.createdByName,
    decisionId: poll.decisionId,
    results: options.map((option) => ({ optionId: option.id, count: poll.votes.filter((vote) => vote.optionId === option.id).length })),
    totalVotes: poll.votes.length,
    myVoteOptionId: poll.votes.find((vote) => vote.voterKey === voterKey)?.optionId ?? null,
    createdAt: poll.createdAt.toISOString(),
  };
}

export function documentDTO(doc: Prisma.MeetingDocumentGetPayload<{ include: typeof documentInclude }>): DocumentDTO {
  return {
    id: doc.id,
    kind: doc.kind as DocumentDTO["kind"],
    name: doc.name,
    url: doc.kind === "upload" ? `/api/meetings/${doc.meetingRecordId}/workspace/documents/${doc.id}/file` : doc.url,
    mimeType: doc.mimeType,
    fileSizeBytes: doc.fileSizeBytes === null ? null : Number(doc.fileSizeBytes),
    accessLevel: doc.accessLevel as DocumentDTO["accessLevel"],
    pinned: doc.pinned,
    uploadedById: doc.uploadedById,
    uploaderName: doc.uploaderName,
    agendaItemId: doc.agendaItemId,
    decisionId: doc.decisionId,
    actionId: doc.actionId,
    annotationCount: doc._count.annotations,
    createdAt: doc.createdAt.toISOString(),
  };
}

export function noteBlockDTO(block: Prisma.MeetingNoteBlockGetPayload<object>): NoteBlockDTO {
  return {
    id: block.id,
    position: block.position,
    type: block.type as NoteBlockDTO["type"],
    text: block.text,
    checked: block.checked,
    version: block.version,
    updatedByName: block.updatedByName,
  };
}

export function questionDTO(question: Prisma.MeetingQuestionGetPayload<object>): QuestionDTO {
  return {
    id: question.id,
    text: question.text,
    authorId: question.authorId,
    authorName: question.authorName,
    status: question.status as QuestionDTO["status"],
    agendaItemId: question.agendaItemId,
    upvotes: question.upvotes,
    createdAt: question.createdAt.toISOString(),
  };
}

export function parkingItemDTO(item: Prisma.MeetingParkingItemGetPayload<object>): ParkingItemDTO {
  return {
    id: item.id,
    text: item.text,
    raisedById: item.raisedById,
    raisedByName: item.raisedByName,
    status: item.status as ParkingItemDTO["status"],
    convertedKind: item.convertedKind,
    convertedId: item.convertedId,
    createdAt: item.createdAt.toISOString(),
  };
}
