/**
 * The workspace protocol — the shared contract between the workspace client
 * and the server ops engine.
 *
 * All durable workspace mutations are typed ops validated with zod and
 * applied server-side after permission checks; accepted ops are broadcast to
 * every connected participant over SSE so all clients converge. The op result
 * payload (authoritative row state) rides along in the broadcast, which makes
 * applying events idempotent — no refetch needed, and reconnections recover
 * by refetching the workspace snapshot once.
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// Viewer permissions (resolved server-side per request — never client-claimed)
// ---------------------------------------------------------------------------

export type WorkspaceRole =
  | "organizer"
  | "host"
  | "cohost"
  | "facilitator"
  | "participant"
  | "guest";

export interface WorkspacePermissions {
  role: WorkspaceRole;
  isOrganizer: boolean;
  isHost: boolean;
  isFacilitator: boolean;
  isGuest: boolean;
  /** Identity used for attribution (userId or guest participant id). */
  actorId: string;
  actorName: string;
  canEditAgenda: boolean;
  canEditNotes: boolean;
  canEditCanvas: boolean;
  canAddDocuments: boolean;
  canManageDocumentAccess: boolean;
  canProposeDecisions: boolean;
  canApproveDecisions: boolean;
  canCreateActions: boolean;
  canManageActions: boolean;
  canCreatePolls: boolean;
  canVote: boolean;
  canAskQuestions: boolean;
  canUseParking: boolean;
  /** Members see internal decisions/actions; guests do not. */
  canSeeInternal: boolean;
  canUseTemplates: boolean;
}

// ---------------------------------------------------------------------------
// DTOs shipped to the client (workspace snapshot)
// ---------------------------------------------------------------------------

export interface AgendaItemDTO {
  id: string;
  position: number;
  title: string;
  description: string;
  presenterName: string;
  timeAllocationMin: number | null;
  priority: "low" | "normal" | "high";
  status: "planned" | "active" | "done" | "parked";
  notes: string;
  decisionCount: number;
  actionCount: number;
  documentCount: number;
}

export interface NoteBlockDTO {
  id: string;
  position: number;
  type: "heading" | "subheading" | "paragraph" | "bullet" | "check" | "quote";
  text: string;
  checked: boolean;
  version: number;
  updatedByName: string;
}

export interface NoteDocDTO {
  id: string;
  visibility: "shared" | "private";
  category: string;
  blocks: NoteBlockDTO[];
  snapshotCount: number;
}

export interface DocumentDTO {
  id: string;
  kind: "upload" | "link";
  name: string;
  url: string;
  mimeType: string;
  fileSizeBytes: number | null;
  accessLevel: "participants" | "hosts";
  pinned: boolean;
  uploadedById: string | null;
  uploaderName: string;
  agendaItemId: string | null;
  decisionId: string | null;
  actionId: string | null;
  annotationCount: number;
  createdAt: string;
}

export interface DecisionDTO {
  id: string;
  title: string;
  description: string;
  proposedById: string | null;
  proposedByName: string;
  ownerName: string;
  agendaItemId: string | null;
  alternatives: string;
  rationale: string;
  status:
    | "proposed"
    | "under-discussion"
    | "pending-approval"
    | "approved"
    | "rejected"
    | "deferred"
    | "superseded";
  outcome: string;
  decidedAt: string | null;
  votingMode: "none" | "yesno" | "multiple";
  anonymousVoting: boolean;
  requiresApproval: boolean;
  visibility: "open" | "internal";
  approvals: { id: string; approverName: string; action: string; note: string; createdAt: string }[];
  actionCount: number;
  documentCount: number;
  createdAt: string;
}

export interface ActionDTO {
  id: string;
  title: string;
  description: string;
  ownerName: string;
  ownerId: string | null;
  creatorId: string | null;
  creatorName: string;
  dueAt: string | null;
  priority: "low" | "normal" | "high" | "urgent";
  status: "proposed" | "assigned" | "accepted" | "blocked" | "completed" | "cancelled";
  blockedReason: string;
  completedAt: string | null;
  decisionId: string | null;
  agendaItemId: string | null;
  source: "human" | "assistant";
  visibility: "open" | "internal";
  events: { id: string; kind: string; actorName: string; text: string; createdAt: string }[];
  createdAt: string;
}

export interface PollDTO {
  id: string;
  question: string;
  kind: "multiple" | "yesno";
  options: { id: string; label: string }[];
  anonymous: boolean;
  status: "open" | "closed";
  deadlineAt: string | null;
  createdByName: string;
  decisionId: string | null;
  results: { optionId: string; count: number }[];
  totalVotes: number;
  myVoteOptionId: string | null;
  createdAt: string;
}

export interface QuestionDTO {
  id: string;
  text: string;
  authorId: string | null;
  authorName: string;
  status: "open" | "answered" | "dismissed";
  agendaItemId: string | null;
  upvotes: number;
  createdAt: string;
}

export interface ParkingItemDTO {
  id: string;
  text: string;
  raisedById: string | null;
  raisedByName: string;
  status: "parked" | "agenda" | "action" | "thread" | "dismissed";
  convertedKind: string | null;
  convertedId: string | null;
  createdAt: string;
}

export interface TimelineEventDTO {
  id: string;
  kind: string;
  actorName: string;
  text: string;
  createdAt: string;
}

export interface TimerState {
  kind: "agenda" | "meeting" | "break";
  running: boolean;
  /** Epoch ms when the current run started (or resumed). */
  startedAtMs: number | null;
  durationMs: number | null;
  /** Remaining ms when paused (null when running/never started). */
  remainingMs: number | null;
  agendaItemId: string | null;
}

export interface StageState {
  kind: "none" | "document" | "canvas";
  documentId: string | null;
  page: number;
  presenterName: string;
}

export interface PersonDTO {
  /** User id, or `guest:<participant id>`. */
  actorId: string;
  name: string;
  role: "organizer" | "host" | "cohost" | "participant" | "guest" | "invited";
}

export interface WorkspaceState {
  meeting: {
    id: string;
    title: string;
    purpose: string;
    status: string;
    meetingKind: string;
    origin: string;
    scheduledStartUtc: string | null;
    organizerName: string;
    seriesId: string | null;
    seriesTitle: string | null;
    occurrenceIndex: number | null;
    state: string;
  };
  workspace: {
    defaultMode: "conversation" | "collaboration" | "presentation";
    activeAgendaItemId: string | null;
    timer: TimerState | null;
    facilitatorUserId: string | null;
    facilitatorName: string | null;
    stage: StageState | null;
  };
  permissions: WorkspacePermissions;
  /** Who can be given an action or the facilitator role: seated or invited, with an identity we know. */
  people: PersonDTO[];
  agenda: AgendaItemDTO[];
  notes: { shared: NoteDocDTO; private: NoteDocDTO | null };
  documents: DocumentDTO[];
  canvas: { version: number; templateId: string };
  decisions: DecisionDTO[];
  actions: ActionDTO[];
  polls: PollDTO[];
  questions: QuestionDTO[];
  parking: ParkingItemDTO[];
  timeline: TimelineEventDTO[];
  outcome: {
    summary: string;
    followUpStatus: "none" | "drafted" | "sent";
    reviewedAt: string | null;
  } | null;
}

// ---------------------------------------------------------------------------
// Ops (client → server). Every op validates with zod and checks permissions.
// ---------------------------------------------------------------------------

export const agendaAddSchema = z.object({
  type: z.literal("agenda.add"),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(""),
  presenterName: z.string().max(80).default(""),
  timeAllocationMin: z.number().int().min(0).max(600).nullable().default(null),
  priority: z.enum(["low", "normal", "high"]).default("normal"),
});

export const agendaUpdateSchema = z.object({
  type: z.literal("agenda.update"),
  itemId: z.string().min(1),
  patch: z.object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    presenterName: z.string().max(80).optional(),
    timeAllocationMin: z.number().int().min(0).max(600).nullable().optional(),
    priority: z.enum(["low", "normal", "high"]).optional(),
    status: z.enum(["planned", "active", "done", "parked"]).optional(),
    notes: z.string().max(4000).optional(),
  }),
});

export const agendaReorderSchema = z.object({
  type: z.literal("agenda.reorder"),
  orderedIds: z.array(z.string().min(1)).max(100),
});

export const agendaRemoveSchema = z.object({
  type: z.literal("agenda.remove"),
  itemId: z.string().min(1),
});

export const noteBlockUpsertSchema = z.object({
  type: z.literal("notes.blockUpsert"),
  docVisibility: z.enum(["shared", "private"]),
  block: z.object({
    id: z.string().min(1).optional(),
    /** Client-side id for new blocks — echoed in the result for id mapping. */
    tempId: z.string().min(1).optional(),
    blockType: z.enum(["heading", "subheading", "paragraph", "bullet", "check", "quote"]),
    text: z.string().max(8000),
    checked: z.boolean().default(false),
    /** Place among the blocks for a new block; existing ones keep theirs. */
    position: z.number().int().min(0).max(100_000).default(0),
    /** Version the edit was based on. Required to change an existing block. */
    baseVersion: z.number().int().min(0).optional(),
  }),
});

export const noteBlockDeleteSchema = z.object({
  type: z.literal("notes.blockDelete"),
  docVisibility: z.enum(["shared", "private"]),
  blockId: z.string().min(1),
});

export const noteSnapshotSchema = z.object({
  type: z.literal("notes.snapshot"),
  docVisibility: z.enum(["shared", "private"]),
  label: z.string().max(120).default(""),
});

export const noteRestoreSchema = z.object({
  type: z.literal("notes.restore"),
  docVisibility: z.enum(["shared", "private"]),
  snapshotId: z.string().min(1),
});

export const canvasApplySchema = z.object({
  type: z.literal("canvas.apply"),
  /** Whole Excalidraw elements; a deleted one is sent with isDeleted set. */
  upserts: z
    .array(
      z.object({
        elementId: z.string().min(1).max(64),
        dataJson: z.string().min(2).max(256_000),
      }),
    )
    .max(80),
  /// Image binaries for image elements: [{ fileId, dataUrl }] (≤1.5 MB each).
  files: z
    .array(z.object({ fileId: z.string().min(1).max(64), dataUrl: z.string().max(2_000_000).regex(/^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/) }))
    .max(8)
    .default([]),
});

export const canvasTemplateSchema = z.object({
  type: z.literal("canvas.template"),
  templateId: z.enum([
    "blank",
    "strategy",
    "brainstorm",
    "swot",
    "project-plan",
    "retrospective",
    "roadmap",
    "decision-matrix",
    "client-workshop",
    "process-map",
    "team-planning",
  ]),
  /** Replacing the canvas requires confirmation client-side; history snapshot is taken first. */
  confirmReplace: z.boolean().default(false),
});

export const canvasSnapshotSchema = z.object({
  type: z.literal("canvas.snapshot"),
});

export const decisionProposeSchema = z.object({
  type: z.literal("decision.propose"),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(4000).default(""),
  agendaItemId: z.string().min(1).nullable().default(null),
  ownerName: z.string().max(80).default(""),
  alternatives: z.string().max(2000).default(""),
  rationale: z.string().max(2000).default(""),
  requiresApproval: z.boolean().default(false),
  votingMode: z.enum(["none", "yesno", "multiple"]).default("none"),
  anonymousVoting: z.boolean().default(false),
  visibility: z.enum(["open", "internal"]).default("open"),
});

export const decisionUpdateSchema = z.object({
  type: z.literal("decision.update"),
  decisionId: z.string().min(1),
  patch: z.object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(4000).optional(),
    ownerName: z.string().max(80).optional(),
    agendaItemId: z.string().min(1).nullable().optional(),
    alternatives: z.string().max(2000).optional(),
    rationale: z.string().max(2000).optional(),
    /** Approved and rejected are set by decision.approve only. */
    status: z
      .enum([
        "proposed",
        "under-discussion",
        "pending-approval",
        "deferred",
        "superseded",
      ])
      .optional(),
    outcome: z.string().max(2000).optional(),
    requiresApproval: z.boolean().optional(),
    visibility: z.enum(["open", "internal"]).optional(),
  }),
});

export const decisionApproveSchema = z.object({
  type: z.literal("decision.approve"),
  decisionId: z.string().min(1),
  action: z.enum(["approve", "reject", "abstain"]),
  note: z.string().max(500).default(""),
});

export const actionCreateSchema = z.object({
  type: z.literal("action.create"),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(""),
  ownerName: z.string().max(80).default(""),
  /** Member user id (or guest actor id) of the owner, when known. */
  ownerUserId: z.string().min(1).nullable().default(null),
  dueAt: z.string().datetime().nullable().default(null),
  priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  agendaItemId: z.string().min(1).nullable().default(null),
  decisionId: z.string().min(1).nullable().default(null),
  visibility: z.enum(["open", "internal"]).default("open"),
  source: z.enum(["human", "assistant"]).default("human"),
});

export const actionUpdateSchema = z.object({
  type: z.literal("action.update"),
  actionId: z.string().min(1),
  patch: z.object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    ownerName: z.string().max(80).optional(),
    ownerUserId: z.string().min(1).nullable().optional(),
    dueAt: z.string().datetime().nullable().optional(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    visibility: z.enum(["open", "internal"]).optional(),
  }),
});

export const actionEventSchema = z.object({
  type: z.literal("action.event"),
  actionId: z.string().min(1),
  kind: z.enum(["accept", "comment", "progress", "block", "unblock", "complete", "reopen"]),
  text: z.string().max(1000).default(""),
});

export const pollCreateSchema = z.object({
  type: z.literal("poll.create"),
  question: z.string().trim().min(1).max(300),
  kind: z.enum(["multiple", "yesno"]).default("multiple"),
  options: z
    .array(z.object({ id: z.string().min(1).max(40), label: z.string().trim().min(1).max(120) }))
    .max(10)
    .default([]),
  anonymous: z.boolean().default(false),
  deadlineAt: z.string().datetime().nullable().default(null),
  decisionId: z.string().min(1).nullable().default(null),
});

export const pollVoteSchema = z.object({
  type: z.literal("poll.vote"),
  pollId: z.string().min(1),
  optionId: z.string().min(1).max(40),
});

export const pollCloseSchema = z.object({
  type: z.literal("poll.close"),
  pollId: z.string().min(1),
});

export const questionAskSchema = z.object({
  type: z.literal("question.ask"),
  text: z.string().trim().min(1).max(500),
  agendaItemId: z.string().min(1).nullable().default(null),
});

export const questionUpdateSchema = z.object({
  type: z.literal("question.update"),
  questionId: z.string().min(1),
  status: z.enum(["open", "answered", "dismissed"]),
  agendaItemId: z.string().min(1).nullable().optional(),
});

export const parkingAddSchema = z.object({
  type: z.literal("parking.add"),
  text: z.string().trim().min(1).max(500),
});

export const parkingUpdateSchema = z.object({
  type: z.literal("parking.update"),
  itemId: z.string().min(1),
  status: z.enum(["parked", "agenda", "action", "thread", "dismissed"]),
  convertedKind: z.string().max(20).nullable().default(null),
  convertedId: z.string().min(1).nullable().default(null),
});

export const documentAddSchema = z.object({
  type: z.literal("document.add"),
  /** Files go through the upload route, which decides where they are stored. */
  kind: z.literal("link"),
  name: z.string().trim().min(1).max(200),
  url: z.string().max(2000).url().regex(/^https?:\/\//i),
  accessLevel: z.enum(["participants", "hosts"]).default("participants"),
  agendaItemId: z.string().min(1).nullable().default(null),
});

export const documentUpdateSchema = z.object({
  type: z.literal("document.update"),
  docId: z.string().min(1),
  patch: z.object({
    accessLevel: z.enum(["participants", "hosts"]).optional(),
    pinned: z.boolean().optional(),
    agendaItemId: z.string().min(1).nullable().optional(),
    decisionId: z.string().min(1).nullable().optional(),
    actionId: z.string().min(1).nullable().optional(),
  }),
});

export const documentRemoveSchema = z.object({
  type: z.literal("document.remove"),
  docId: z.string().min(1),
});

export const documentAnnotateSchema = z.object({
  type: z.literal("document.annotate"),
  docId: z.string().min(1),
  page: z.number().int().min(0).max(10000).default(1),
  kind: z.enum(["highlight", "comment", "ink"]),
  dataJson: z.string().min(2).max(100_000),
});

export const timerSetSchema = z.object({
  type: z.literal("facilitate.timer"),
  action: z.enum(["start", "pause", "resume", "stop", "extend"]),
  kind: z.enum(["agenda", "meeting", "break"]).default("agenda"),
  durationMs: z.number().int().min(1000).max(24 * 3600 * 1000).optional(),
  agendaItemId: z.string().min(1).nullable().default(null),
});

export const facilitateSetSchema = z.object({
  type: z.literal("facilitate.setActive"),
  agendaItemId: z.string().min(1).nullable(),
});

export const facilitateStageSchema = z.object({
  type: z.literal("facilitate.stage"),
  stage: z.object({
    kind: z.enum(["none", "document", "canvas"]),
    documentId: z.string().min(1).nullable().default(null),
    page: z.number().int().min(1).max(10_000).default(1),
  }),
});

export const canvasFocusSchema = z.object({
  type: z.literal("facilitate.canvasFocus"),
  frameId: z.string().min(1).max(64),
});

export const setFacilitatorSchema = z.object({
  type: z.literal("facilitate.setFacilitator"),
  /** Target user id, or null to return facilitation to the host. */
  userId: z.string().min(1).nullable(),
});

export const outcomeReviewSchema = z.object({
  type: z.literal("outcome.review"),
  summary: z.string().max(8000).default(""),
  reviewJson: z.string().max(20_000).default("{}"),
});

export const outcomeFollowUpSchema = z.object({
  type: z.literal("outcome.followUp"),
  recipients: z.array(z.string().email().max(200)).max(20).default([]),
});

export const workspaceOpSchema = z.discriminatedUnion("type", [
  agendaAddSchema,
  agendaUpdateSchema,
  agendaReorderSchema,
  agendaRemoveSchema,
  noteBlockUpsertSchema,
  noteBlockDeleteSchema,
  noteSnapshotSchema,
  noteRestoreSchema,
  canvasApplySchema,
  canvasTemplateSchema,
  canvasSnapshotSchema,
  decisionProposeSchema,
  decisionUpdateSchema,
  decisionApproveSchema,
  actionCreateSchema,
  actionUpdateSchema,
  actionEventSchema,
  pollCreateSchema,
  pollVoteSchema,
  pollCloseSchema,
  questionAskSchema,
  questionUpdateSchema,
  parkingAddSchema,
  parkingUpdateSchema,
  documentAddSchema,
  documentUpdateSchema,
  documentRemoveSchema,
  documentAnnotateSchema,
  timerSetSchema,
  facilitateSetSchema,
  facilitateStageSchema,
  canvasFocusSchema,
  setFacilitatorSchema,
  outcomeReviewSchema,
  outcomeFollowUpSchema,
]);

/** Parsed, canonical form (server-side, after defaults are applied). */
export type WorkspaceOp = z.infer<typeof workspaceOpSchema>;

/** Client-facing form — defaults optional, exactly what callers write. */
export type WorkspaceOpInput = z.input<typeof workspaceOpSchema>;

// ---------------------------------------------------------------------------
// Events (server → clients over SSE)
// ---------------------------------------------------------------------------

/** A durable op was accepted — every client applies the payload (idempotent). */
export interface WorkspaceOpEvent {
  seq: number;
  ts: number;
  kind: "op";
  actorId: string;
  actorName: string;
  opType: string;
  /** The op as accepted (canonical form). */
  op: WorkspaceOp;
  /** The authoritative resulting state for the touched entity. */
  result: unknown;
  /**
   * Receiver gating for the SSE stream: "internal" (members only — guests
   * are skipped) or "hosts" (hosts/organizer only). Absent = everyone.
   */
  visibility?: "internal" | "hosts";
}

/** Something the receiver could see until now was restricted. */
export interface WorkspaceWithdrawEvent {
  seq: number;
  ts: number;
  kind: "withdraw";
  list: "documents" | "decisions" | "actions";
  id: string;
  /** Sent only to viewers below this level; the others still see the item. */
  above: "internal" | "hosts";
}

/** The receiver's own rights changed: load the workspace again. */
export interface WorkspaceAccessEvent {
  seq: number;
  ts: number;
  kind: "access";
}

/** Ephemeral presence relay (cursors, viewport, follow state). */
export interface WorkspacePresenceEvent {
  seq: number;
  ts: number;
  kind: "presence";
  actorId: string;
  actorName: string;
  presence: {
    type: "cursor" | "leave";
    x?: number;
    y?: number;
    scrollX?: number;
    scrollY?: number;
    zoom?: number;
  };
}

/** A line for the meeting's timeline, written with the change it is about. */
export interface WorkspaceActivityEvent {
  seq: number;
  ts: number;
  kind: "activity";
  entry: TimelineEventDTO;
  visibility?: "internal" | "hosts";
}

export type WorkspaceSseEvent = WorkspaceActivityEvent | WorkspaceOpEvent | WorkspacePresenceEvent | WorkspaceWithdrawEvent | WorkspaceAccessEvent;

/** Whether an event may be sent to a viewer. The stream route enforces it. */
export function canReceive(
  event: WorkspaceSseEvent,
  viewer: Pick<WorkspacePermissions, "canSeeInternal" | "isHost" | "isOrganizer">,
): boolean {
  const reaches = (level: "internal" | "hosts") => (level === "internal" ? viewer.canSeeInternal : viewer.isHost || viewer.isOrganizer);
  if (event.kind === "op" || event.kind === "activity") return !event.visibility || reaches(event.visibility);
  if (event.kind === "withdraw") return !reaches(event.above);
  return true;
}
