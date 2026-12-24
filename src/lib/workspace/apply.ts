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
  WorkspaceActivityEvent,
  WorkspaceOp,
  WorkspaceState,
  WorkspaceWithdrawEvent,
} from "./protocol";

/**
 * How a change becomes part of the workspace on screen. Every change arrives
 * twice for the person who made it (as the answer and over the stream) and
 * may arrive out of order, so applying one again must change nothing.
 */

/** What the server says happened: the fields present depend on the change. */
interface Result {
  agenda?: AgendaItemDTO[];
  activeAgendaItemId?: string | null;
  orderedIds?: string[];
  item?: AgendaItemDTO | ParkingItemDTO;
  docVisibility?: "shared" | "private";
  block?: NoteBlockDTO;
  blocks?: NoteBlockDTO[];
  blockId?: string;
  shiftFrom?: number | null;
  snapshotCount?: number;
  templateId?: string;
  decision?: DecisionDTO;
  action?: ActionDTO;
  poll?: PollDTO;
  question?: QuestionDTO;
  document?: DocumentDTO;
  docId?: string;
  annotationCount?: number;
  timer?: TimerState | null;
  stage?: StageState | null;
  facilitatorUserId?: string | null;
  facilitatorName?: string | null;
  outcome?: WorkspaceState["outcome"];
}

type Row = { id: string };

function put<T extends Row>(list: T[], item: T | undefined): T[] {
  if (!item) return list;
  return list.some((row) => row.id === item.id) ? list.map((row) => (row.id === item.id ? item : row)) : [...list, item];
}

function applyBlock(doc: NoteDocDTO, block: NoteBlockDTO, shiftFrom: number | null | undefined): NoteDocDTO {
  const known = doc.blocks.find((row) => row.id === block.id);
  // The answer to an older save can come in after a newer one.
  if (known && known.version > block.version) return doc;
  const others =
    !known && typeof shiftFrom === "number"
      ? doc.blocks.map((row) => (row.position >= shiftFrom ? { ...row, position: row.position + 1 } : row))
      : doc.blocks;
  return { ...doc, blocks: put(others, known ? { ...block, position: known.position } : block).sort((a, b) => a.position - b.position) };
}

export function applyChange(state: WorkspaceState, opType: WorkspaceOp["type"] | string, raw: unknown): WorkspaceState {
  const result = (raw ?? {}) as Result;
  const workspace = (patch: Partial<WorkspaceState["workspace"]>): WorkspaceState => ({ ...state, workspace: { ...state.workspace, ...patch } });
  const notes = (change: (doc: NoteDocDTO) => NoteDocDTO): WorkspaceState => {
    const which = result.docVisibility ?? "shared";
    const doc = state.notes[which];
    return doc ? { ...state, notes: { ...state.notes, [which]: change(doc) } } : state;
  };

  switch (opType) {
    case "agenda.add":
      return { ...state, agenda: put(state.agenda, result.item as AgendaItemDTO | undefined) };
    case "agenda.update":
    case "agenda.remove":
    case "facilitate.setActive":
      if (!result.agenda) return state;
      return { ...workspace({ activeAgendaItemId: result.activeAgendaItemId ?? null }), agenda: result.agenda };
    case "agenda.reorder": {
      const place = new Map((result.orderedIds ?? []).map((id, index) => [id, index]));
      const agenda = state.agenda.map((item) => ({ ...item, position: place.get(item.id) ?? item.position }));
      return { ...state, agenda: agenda.sort((a, b) => a.position - b.position) };
    }
    case "notes.blockUpsert":
      return result.block ? notes((doc) => applyBlock(doc, result.block!, result.shiftFrom)) : state;
    case "notes.blockDelete":
      return notes((doc) => ({ ...doc, blocks: doc.blocks.filter((block) => block.id !== result.blockId) }));
    case "notes.restore":
      return result.blocks ? notes((doc) => ({ ...doc, blocks: result.blocks!, snapshotCount: result.snapshotCount ?? doc.snapshotCount })) : state;
    case "notes.snapshot":
      return notes((doc) => ({ ...doc, snapshotCount: result.snapshotCount ?? doc.snapshotCount }));
    case "canvas.template":
      return { ...state, canvas: { ...state.canvas, templateId: result.templateId ?? state.canvas.templateId } };
    case "decision.propose":
    case "decision.update":
    case "decision.approve":
      return { ...state, decisions: put(state.decisions, result.decision) };
    case "action.create":
    case "action.update":
    case "action.event":
      return { ...state, actions: put(state.actions, result.action) };
    case "poll.create":
    case "poll.vote":
    case "poll.close": {
      if (!result.poll) return state;
      // What others hear about a poll never says who chose what, so my own
      // choice is known from my own vote only.
      const mine = result.poll.myVoteOptionId ?? state.polls.find((poll) => poll.id === result.poll!.id)?.myVoteOptionId ?? null;
      return { ...state, polls: put(state.polls, { ...result.poll, myVoteOptionId: mine }) };
    }
    case "question.ask":
    case "question.update":
      return { ...state, questions: put(state.questions, result.question) };
    case "parking.add":
    case "parking.update":
      return { ...state, parking: put(state.parking, result.item as ParkingItemDTO | undefined) };
    case "document.add":
    case "document.update":
      return { ...state, documents: put(state.documents, result.document) };
    case "document.remove":
      return { ...state, documents: state.documents.filter((doc) => doc.id !== result.docId) };
    case "document.annotate":
      return {
        ...state,
        documents: state.documents.map((doc) => (doc.id === result.docId ? { ...doc, annotationCount: result.annotationCount ?? doc.annotationCount } : doc)),
      };
    case "facilitate.timer":
      return workspace({ timer: result.timer ?? null });
    case "facilitate.stage":
      return workspace({ stage: result.stage ?? null });
    case "facilitate.setFacilitator":
      return workspace({ facilitatorUserId: result.facilitatorUserId ?? null, facilitatorName: result.facilitatorName ?? null });
    case "outcome.review":
    case "outcome.followUp":
      return result.outcome ? { ...state, outcome: result.outcome } : state;
    default:
      return state;
  }
}

export function applyWithdrawal(state: WorkspaceState, event: Pick<WorkspaceWithdrawEvent, "list" | "id">): WorkspaceState {
  return { ...state, [event.list]: (state[event.list] as Row[]).filter((row) => row.id !== event.id) };
}

export function applyActivity(state: WorkspaceState, { entry }: Pick<WorkspaceActivityEvent, "entry">): WorkspaceState {
  if (state.timeline.some((row) => row.id === entry.id)) return state;
  return { ...state, timeline: [entry, ...state.timeline].slice(0, 100) };
}

/** Counted from what this viewer can see, so a number never hints at more. */
export function withCounts(state: WorkspaceState): WorkspaceState {
  const count = <T,>(list: T[], key: (row: T) => string | null, id: string) => list.reduce((sum, row) => sum + (key(row) === id ? 1 : 0), 0);
  return {
    ...state,
    agenda: state.agenda.map((item) => ({
      ...item,
      decisionCount: count(state.decisions, (row) => row.agendaItemId, item.id),
      actionCount: count(state.actions, (row) => row.agendaItemId, item.id),
      documentCount: count(state.documents, (row) => row.agendaItemId, item.id),
    })),
    decisions: state.decisions.map((item) => ({
      ...item,
      actionCount: count(state.actions, (row) => row.decisionId, item.id),
      documentCount: count(state.documents, (row) => row.decisionId, item.id),
    })),
  };
}
