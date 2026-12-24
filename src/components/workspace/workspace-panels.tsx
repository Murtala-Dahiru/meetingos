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
 * A tab is mounted when it is first opened and then stays, so drafts, scroll
 * position and the whiteboard survive switching between tabs.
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
import { EmptyHint, MiniInput, NoticeRow, PanelHeader } from "@/components/workspace/panel-primitives";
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
import { showTime } from "@/lib/display-clock";
import type { ChatMessageView } from "@/lib/meetings/signals";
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

const TAB_GROUPS: { label: string; ids: WorkspaceTabId[] }[] = [
  { label: "Plan", ids: ["agenda", "documents"] },
  { label: "Capture", ids: ["notes", "canvas"] },
  { label: "Outcomes", ids: ["decisions", "actions"] },
  { label: "Engage", ids: ["chat", "questions", "polls", "parking"] },
  { label: "Record", ids: ["activity"] },
];

/**
 * The workspace surface. `chatSlot` injects the meeting chat (the live room
 * passes the engine-backed panel; the page passes the persisted history).
 *
 * layout "rail" (Meeting Passport page, ≥ lg): a grouped vertical tool rail
 * beside the panel. layout "tabs" (live room side panel, narrow screens): a
 * compact horizontal strip.
 */
export function WorkspacePanels({
  activeTab,
  onTabChange,
  chatSlot,
  className,
  onStageDocument,
  layout = "tabs",
}: {
  activeTab: WorkspaceTabId;
  onTabChange: (tab: WorkspaceTabId) => void;
  chatSlot?: React.ReactNode;
  className?: string;
  onStageDocument?: (document: WorkspaceState["documents"][number]) => void;
  layout?: "tabs" | "rail";
}) {
  const { state, notice, setNotice, status } = useWorkspace();
  const tabs = useWorkspaceTabs(state);
  const allTabs: WorkspaceTab[] = chatSlot
    ? [...tabs, { id: "chat", label: "Chat", icon: MessageSquare }]
    : tabs;
  const byId = new Map(allTabs.map((tab) => [tab.id as string, tab]));

  return (
    <div className={cn("flex min-h-0 flex-1 bg-background", layout === "rail" ? "flex-col lg:flex-row" : "flex-col", className)}>
      {/* grouped tool rail (wide screens) */}
      {layout === "rail" ? (
        <nav
          aria-label="Meeting tools"
          className="hidden w-48 shrink-0 flex-col gap-4 overflow-y-auto border-r px-2 py-3 lg:flex"
        >
          {TAB_GROUPS.map((group) => {
            const items = group.ids.map((id) => byId.get(id)).filter((tab): tab is WorkspaceTab => Boolean(tab));
            if (items.length === 0) return null;
            return (
              <div key={group.label}>
                <p className="eyebrow px-2.5 pb-1">{group.label}</p>
                <ul role="tablist" aria-orientation="vertical" aria-label={group.label}>
                  {items.map((tab) => {
                    const active = activeTab === tab.id;
                    return (
                      <li key={tab.id} role="presentation">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => onTabChange(tab.id)}
                          className={cn(
                            "flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                            active
                              ? "bg-surface-strong font-medium text-foreground"
                              : "text-muted-foreground hover:bg-surface hover:text-foreground",
                          )}
                        >
                          <tab.icon className={cn("size-4", active ? "text-brand-600" : "text-subtle-foreground")} aria-hidden="true" />
                          <span className="flex-1 truncate text-left">{tab.label}</span>
                          {tab.badge ? (
                            <span className="text-[11px] tabular-nums text-subtle-foreground">{tab.badge}</span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* compact strip (narrow screens, live room) */}
      <div
        className={cn(
          "flex shrink-0 items-center gap-0.5 overflow-x-auto border-b px-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          layout === "rail" && "lg:hidden",
        )}
        role="tablist"
      >
        {allTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => onTabChange(tab.id)}
            className={cn(
              "flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-medium transition-colors",
              activeTab === tab.id
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <tab.icon className="size-3.5" aria-hidden="true" />
            {tab.label}
            {tab.badge ? (
              <span className="rounded-full bg-surface-strong px-1.5 text-[10px] font-semibold tabular-nums text-muted-foreground">{tab.badge}</span>
            ) : null}
          </button>
        ))}
      </div>

      {status === "reconnecting" ? <NoticeRow>The connection was lost. Changes by others show up once it is back.</NoticeRow> : null}
      {notice ? (
        <NoticeRow>
          <span className="flex items-start gap-2">
            <span className="flex-1">{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="font-semibold hover:underline">
              Dismiss
            </button>
          </span>
        </NoticeRow>
      ) : null}

      {/* panels, mounted when first opened */}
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
    </div>
  );
}

/** Mounts its panel when first shown and keeps it after that. */
function PanelLayer({ visible, children }: { visible: boolean; children: React.ReactNode }) {
  const [opened, setOpened] = React.useState(visible);
  if (visible && !opened) setOpened(true);
  if (!opened) return null;
  return (
    <div
      className={cn("absolute inset-0 min-h-0 flex-col", visible ? "flex" : "hidden")}
      aria-hidden={!visible}
    >
      {children}
    </div>
  );
}

/** The meeting's chat outside the call: the same messages, before and after. */
export function WorkspaceChatPanel({ meetingId, visible }: { meetingId: string; visible: boolean }) {
  const { state, setNotice } = useWorkspace();
  const [messages, setMessages] = React.useState<ChatMessageView[] | null>(null);
  const [canWrite, setCanWrite] = React.useState(false);
  const [text, setText] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const lastSeq = React.useRef(0);
  const endRef = React.useRef<HTMLDivElement | null>(null);

  const add = React.useCallback((incoming: ChatMessageView[]) => {
    lastSeq.current = Math.max(lastSeq.current, ...incoming.map((message) => message.seq));
    setMessages((current) => {
      const known = new Set(current?.map((message) => message.id));
      const fresh = incoming.filter((message) => !known.has(message.id));
      return current && fresh.length === 0 ? current : [...(current ?? []), ...fresh].sort((a, b) => a.seq - b.seq);
    });
  }, []);

  const live = state.meeting.state === "live";
  React.useEffect(() => {
    if (!visible) return;
    let active = true;
    const load = async () => {
      const response = await fetch(`/api/meetings/${meetingId}/chat${lastSeq.current ? `?afterSeq=${lastSeq.current}` : ""}`, { cache: "no-store" }).catch(() => null);
      const data = (await response?.json().catch(() => null)) as { ok?: boolean; messages?: ChatMessageView[]; canWrite?: boolean } | null;
      if (!active) return;
      if (data?.ok && data.messages) {
        setCanWrite(Boolean(data.canWrite));
        add(data.messages);
      } else if (response && [403, 404].includes(response.status)) add([]);
    };
    void load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && void load(), live ? 4000 : 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [add, live, meetingId, visible]);

  const count = messages?.length ?? 0;
  React.useEffect(() => {
    if (visible) endRef.current?.scrollIntoView({ block: "nearest" });
  }, [count, visible]);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    const response = await fetch(`/api/meetings/${meetingId}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as { ok?: boolean; message?: ChatMessageView | string } | null;
    setSending(false);
    if (data?.ok && typeof data.message === "object") {
      add([data.message]);
      setText("");
    } else setNotice(typeof data?.message === "string" ? data.message : "Your message wasn't sent. Check your connection.");
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader icon={<MessageSquare className="size-4 text-brand-600" aria-hidden="true" />} title="Chat" />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {!messages ? (
          <p className="py-4 text-center text-xs text-muted-foreground">Loading chat…</p>
        ) : messages.length === 0 ? (
          <EmptyHint icon={<MessageSquare className="size-7" aria-hidden="true" />}>
            No messages yet. What is written during the meeting stays here.
          </EmptyHint>
        ) : (
          <ul className="space-y-3">
            {messages.map((message) => (
              <li key={message.id} className="text-sm">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  {message.participant.name}
                  <span className="ml-1.5 font-normal">
                    {showTime(message.createdAt, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </span>
                </p>
                <p className="whitespace-pre-wrap break-words leading-snug">{message.body}</p>
              </li>
            ))}
          </ul>
        )}
        <div ref={endRef} />
      </div>
      {canWrite ? (
        <form
          className="flex items-center gap-2 border-t px-3 py-2"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <MiniInput value={text} onChange={(event) => setText(event.target.value)} placeholder="Write a message" aria-label="Message" maxLength={1000} />
          <button
            type="submit"
            disabled={!text.trim() || sending}
            className="shrink-0 rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-ink-foreground hover:bg-ink-hover disabled:opacity-50"
          >
            Send
          </button>
        </form>
      ) : messages ? (
        <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">Only people who were in the meeting can write here.</p>
      ) : null}
    </div>
  );
}
