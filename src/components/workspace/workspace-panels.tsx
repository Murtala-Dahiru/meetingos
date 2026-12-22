"use client";

/**
 * The workspace panel suite — every capability of the meeting room in one
 * tabbed surface: Agenda, Notes, Whiteboard, Documents, Decisions, Actions,
 * Chat, Polls, Questions, Parking lot and Activity.
 *
 * The SAME component drives two contexts:
 * - inside the Live Room (compact, beside the video stages), and
 * - the persistent meeting workspace page (preparation / after the call).
 *
 * Tabs keep their components mounted (hidden via CSS) while the panel is
 * open so switching tabs never unmounts collaborative state — the
 * whiteboard, notes and unsaved drafts survive exactly as they are.
 */

import * as React from "react";
import dynamic from "next/dynamic";
import {
  FileText,
  Gavel,
  ListChecks,
  ListTodo,
  MessageSquare,
  NotebookPen,
  PenTool,
  SquareParking,
  Vote,
  BarChart3,
  HelpCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { AgendaPanel } from "@/components/workspace/agenda-panel";
import { NotesPanel } from "@/components/workspace/notes-panel";
import { DecisionsPanel } from "@/components/workspace/decisions-panel";
import { ActionsPanel } from "@/components/workspace/actions-panel";
import {
  ParkingPanel,
  PollsPanel,
  QuestionsPanel,
  TimelinePanel,
} from "@/components/workspace/participation-panels";
import { DocumentsPanel } from "@/components/workspace/documents-panel";
import type { WorkspaceState } from "@/lib/workspace/protocol";

const CanvasBoard = dynamic(() => import("@/components/workspace/canvas-excalidraw"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading the whiteboard…</div>
  ),
});

export type WorkspaceTabId =
  | "agenda"
  | "notes"
  | "canvas"
  | "documents"
  | "decisions"
  | "actions"
  | "polls"
  | "questions"
  | "parking"
  | "activity"
  | "chat";

export interface WorkspaceTab {
  id: WorkspaceTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

export function useWorkspaceTabs(state: WorkspaceState): WorkspaceTab[] {
  return React.useMemo(() => {
    const openQuestions = state.questions.filter((question) => question.status === "open").length;
    const openPolls = state.polls.filter((poll) => poll.status === "open").length;
    return [
      { id: "agenda", label: "Agenda", icon: ListChecks, badge: state.agenda.length },
      { id: "notes", label: "Notes", icon: NotebookPen },
      { id: "canvas", label: "Whiteboard", icon: PenTool },
      { id: "documents", label: "Docs", icon: FileText, badge: state.documents.length },
      { id: "decisions", label: "Decisions", icon: Gavel, badge: state.decisions.length },
      { id: "actions", label: "Actions", icon: ListTodo, badge: state.actions.length },
      { id: "polls", label: "Polls", icon: Vote, badge: openPolls },
      { id: "questions", label: "Q&A", icon: HelpCircle, badge: openQuestions },
      { id: "parking", label: "Parking", icon: SquareParking, badge: state.parking.filter((item) => item.status === "parked").length },
      { id: "activity", label: "Activity", icon: BarChart3 },
    ] satisfies WorkspaceTab[];
  }, [state.agenda.length, state.documents.length, state.decisions.length, state.actions.length, state.questions, state.polls, state.parking]);
}

/**
 * The workspace surface. `chatSlot` injects the meeting chat (the live room
 * passes the engine-backed panel; the page passes the persisted history).
 */
export function WorkspacePanels({
  activeTab,
  onTabChange,
  chatSlot,
  className,
  onStageDocument,
}: {
  activeTab: WorkspaceTabId | "chat";
  onTabChange: (tab: WorkspaceTabId | "chat") => void;
  chatSlot?: React.ReactNode;
  className?: string;
  onStageDocument?: (document: WorkspaceState["documents"][number]) => void;
}) {
  const { state } = useWorkspace();
  const tabs = useWorkspaceTabs(state);

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col bg-background", className)}>
      {/* tab strip */}
      <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b bg-slate-50 px-1.5" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => onTabChange(tab.id)}
            className={cn(
              "flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-medium transition-colors",
              activeTab === tab.id
                ? "border-brand-600 text-brand-700"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <tab.icon className="size-3.5" aria-hidden="true" />
            {tab.label}
            {tab.badge ? (
              <span className="rounded-full bg-muted px-1.5 text-[10px] font-semibold tabular-nums">{tab.badge}</span>
            ) : null}
          </button>
        ))}
        {chatSlot ? (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "chat"}
            onClick={() => onTabChange("chat")}
            className={cn(
              "flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-medium transition-colors",
              activeTab === "chat" ? "border-brand-600 text-brand-700" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <MessageSquare className="size-3.5" aria-hidden="true" />
            Chat
          </button>
        ) : null}
      </div>

      {/* panels — mounted once, kept alive while the surface is open */}
      <div className="relative min-h-0 flex-1">
        <PanelLayer visible={activeTab === "agenda"}>
          <AgendaPanel />
        </PanelLayer>
        <PanelLayer visible={activeTab === "notes"}>
          <NotesPanel />
        </PanelLayer>
        <PanelLayer visible={activeTab === "canvas"}>
          <CanvasBoard />
        </PanelLayer>
        <PanelLayer visible={activeTab === "documents"}>
          <DocumentsPanel onStage={onStageDocument} />
        </PanelLayer>
        <PanelLayer visible={activeTab === "decisions"}>
          <DecisionsPanel />
        </PanelLayer>
        <PanelLayer visible={activeTab === "actions"}>
          <ActionsPanel />
        </PanelLayer>
        <PanelLayer visible={activeTab === "polls"}>
          <PollsPanel />
        </PanelLayer>
        <PanelLayer visible={activeTab === "questions"}>
          <QuestionsPanel />
        </PanelLayer>
        <PanelLayer visible={activeTab === "parking"}>
          <ParkingPanel />
        </PanelLayer>
        <PanelLayer visible={activeTab === "activity"}>
          <TimelinePanel />
        </PanelLayer>
        {chatSlot ? (
          <PanelLayer visible={activeTab === "chat"}>{chatSlot}</PanelLayer>
        ) : null}
      </div>
    </div>
  );
}

/** Keeps children mounted when hidden — collaborative state survives tab switches. */
function PanelLayer({ visible, children }: { visible: boolean; children: React.ReactNode }) {
  return (
    <div
      className={cn("absolute inset-0 flex min-h-0 flex-col", visible ? "flex" : "hidden")}
      aria-hidden={!visible}
    >
      {children}
    </div>
  );
}

/** The chat surface for the persistent workspace page (persisted history). */
export function WorkspaceChatPanel({ meetingId }: { meetingId: string }) {
  const [messages, setMessages] = React.useState<
    { id: string; name: string; body: string; createdAt: string }[] | null
  >(null);

  React.useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch(`/api/meetings/${meetingId}/chat`, { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as {
          ok: boolean;
          messages?: { id: string; body: string; createdAt: string; participant: { name: string } | null }[];
        };
        if (active && data.ok && data.messages) {
          setMessages(
            data.messages.map((message) => ({
              id: message.id,
              name: message.participant?.name ?? "Participant",
              body: message.body,
              createdAt: message.createdAt,
            })),
          );
        }
      } catch {
        if (active) setMessages([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [meetingId]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <MessageSquare className="size-4 text-brand-600" aria-hidden="true" />
        <h2 className="text-sm font-semibold tracking-tight">Meeting chat</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {!messages ? (
          <p className="py-4 text-center text-xs text-muted-foreground">Loading chat…</p>
        ) : messages.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted-foreground">
            No chat yet — messages sent during the live meeting are kept here.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {messages.map((message) => (
              <li key={message.id} className="text-sm">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  {message.name}
                  <span className="ml-1.5 font-normal">
                    {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </p>
                <p className="whitespace-pre-wrap leading-snug">{message.body}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="border-t px-3 py-2 text-[11px] text-muted-foreground">
        Chat continues with the participants in the live room — this is the persistent record.
      </p>
    </div>
  );
}
