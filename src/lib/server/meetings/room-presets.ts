/**
 * Room presets — one meeting, one working environment.
 *
 * Different meetings need different tools up front: a brainstorm emphasizes
 * the whiteboard, a board meeting emphasizes documents and decisions, a
 * one-on-one emphasizes conversation and notes. A preset configures the
 * initial layout and emphasized tools when the room opens; users can always
 * customize the room afterwards. Presets are configurations, not separate
 * applications.
 */

export type RoomMode = "conversation" | "collaboration" | "presentation";

export interface RoomPreset {
  id: string;
  label: string;
  description: string;
  /** Initial room mode when the live room opens. */
  defaultMode: RoomMode;
  /** Which workspace panel is opened first in collaboration mode. */
  defaultPanel: string;
  /** Tools the room surfaces prominently (labels for the schedule picker). */
  emphasize: string[];
  /** Suggested agenda topics for the preset. */
  agendaSeeds: string[];
  /** Suggested canvas template (applied only when the host chooses it). */
  canvasTemplate: string;
  /** Whether the facilitation tools (timer, parking lot) start expanded. */
  facilitation: boolean;
}

export const ROOM_PRESETS: RoomPreset[] = [
  {
    id: "executive",
    label: "Executive Meeting",
    description: "Decisions first: tight agenda, formal approvals, clear owners.",
    defaultMode: "collaboration",
    defaultPanel: "agenda",
    emphasize: ["Agenda", "Decisions", "Actions"],
    agendaSeeds: ["Context (2 min)", "Decision 1", "Decision 2", "Wrap-up & owners"],
    canvasTemplate: "decision-matrix",
    facilitation: true,
  },
  {
    id: "strategy",
    label: "Strategy Session",
    description: "Whiteboard-led: frame, explore, converge on direction.",
    defaultMode: "collaboration",
    defaultPanel: "canvas",
    emphasize: ["Whiteboard", "Parking lot", "Timer"],
    agendaSeeds: ["Where we are", "Options", "Direction", "First moves"],
    canvasTemplate: "strategy",
    facilitation: true,
  },
  {
    id: "team",
    label: "Team Meeting",
    description: "Balanced default: updates, discussion and follow-ups.",
    defaultMode: "conversation",
    defaultPanel: "agenda",
    emphasize: ["Agenda", "Notes", "Actions"],
    agendaSeeds: ["Check-in", "Updates", "Blockers", "Action review"],
    canvasTemplate: "team-planning",
    facilitation: false,
  },
  {
    id: "client",
    label: "Client Meeting",
    description: "Presentation stage with shared notes and clear next steps.",
    defaultMode: "presentation",
    defaultPanel: "documents",
    emphasize: ["Documents", "Presentation", "Next steps"],
    agendaSeeds: ["Recap", "Discussion", "Proposal", "Next steps"],
    canvasTemplate: "client-workshop",
    facilitation: false,
  },
  {
    id: "sales",
    label: "Sales Meeting",
    description: "Proposal on stage, objections tracked, commitments captured.",
    defaultMode: "presentation",
    defaultPanel: "documents",
    emphasize: ["Documents", "Actions", "Questions"],
    agendaSeeds: ["Discovery", "Demo", "Objections", "Commitments"],
    canvasTemplate: "client-workshop",
    facilitation: false,
  },
  {
    id: "interview",
    label: "Interview",
    description: "Conversation-focused with a private notes panel.",
    defaultMode: "conversation",
    defaultPanel: "notes",
    emphasize: ["Conversation", "Private notes"],
    agendaSeeds: ["Intro", "Experience", "Role-specific", "Candidate questions"],
    canvasTemplate: "blank",
    facilitation: false,
  },
  {
    id: "review",
    label: "Project Review",
    description: "Status, risks and decisions against the plan.",
    defaultMode: "collaboration",
    defaultPanel: "actions",
    emphasize: ["Actions", "Decisions", "Whiteboard"],
    agendaSeeds: ["Status", "Risks", "Decisions needed", "Revised plan"],
    canvasTemplate: "project-plan",
    facilitation: true,
  },
  {
    id: "brainstorm",
    label: "Brainstorming",
    description: "Whiteboard and voting front and center.",
    defaultMode: "collaboration",
    defaultPanel: "canvas",
    emphasize: ["Whiteboard", "Polls", "Parking lot"],
    agendaSeeds: ["Framing", "Diverge", "Cluster", "Vote", "Top ideas"],
    canvasTemplate: "brainstorm",
    facilitation: true,
  },
  {
    id: "workshop",
    label: "Workshop",
    description: "Facilitated exercises on a shared canvas with timers.",
    defaultMode: "collaboration",
    defaultPanel: "canvas",
    emphasize: ["Whiteboard", "Timer", "Questions", "Polls"],
    agendaSeeds: ["Warm-up", "Exercise 1", "Exercise 2", "Synthesis"],
    canvasTemplate: "process-map",
    facilitation: true,
  },
  {
    id: "board",
    label: "Board Meeting",
    description: "Documents and formal decision records with approvals.",
    defaultMode: "presentation",
    defaultPanel: "documents",
    emphasize: ["Documents", "Decisions", "Approvals"],
    agendaSeeds: ["Approve minutes", "Reports", "Resolutions", "AOB"],
    canvasTemplate: "blank",
    facilitation: true,
  },
  {
    id: "one-on-one",
    label: "One-on-One",
    description: "Conversation with shared and private notes.",
    defaultMode: "conversation",
    defaultPanel: "notes",
    emphasize: ["Conversation", "Notes", "Personal actions"],
    agendaSeeds: ["How it's going", "Feedback", "Growth", "Follow-ups"],
    canvasTemplate: "blank",
    facilitation: false,
  },
  {
    id: "training",
    label: "Training Session",
    description: "Present material, take questions, check understanding.",
    defaultMode: "presentation",
    defaultPanel: "documents",
    emphasize: ["Presentation", "Questions", "Polls"],
    agendaSeeds: ["Objectives", "Core material", "Practice", "Q&A"],
    canvasTemplate: "blank",
    facilitation: true,
  },
];

const DEFAULT_PRESET: RoomPreset = ROOM_PRESETS.find((preset) => preset.id === "team")!;

export function roomPresetById(id: string): RoomPreset {
  return ROOM_PRESETS.find((preset) => preset.id === id) ?? DEFAULT_PRESET;
}
