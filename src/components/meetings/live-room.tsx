"use client";

/**
 * The live room on the whole screen: people, what they present, and the
 * meeting's workspace.
 *
 * Every view arranges the same picture tiles, so changing it never
 * interrupts anyone's video. The workspace is optional: if it can't be
 * loaded, the meeting goes on without it.
 */

import * as React from "react";
import dynamic from "next/dynamic";
import { Captions as CaptionsIcon, ChevronLeft, ChevronRight, Loader2, Lock, Minimize2, PictureInPicture2, Presentation, Users, X, type LucideIcon } from "lucide-react";
import { LogoMark } from "@/components/shared/logo";
import { useMediaQuery } from "@/components/inbox/shared";
import { MeetingChatPanel } from "@/components/meetings/meeting-chat-panel";
import { HandQueue, MeetingNews, MeetingNotices } from "@/components/meetings/meeting-notices";
import { MeetingParticipantsPanel } from "@/components/meetings/meeting-participants-panel";
import { Captions, MeetingStage } from "@/components/meetings/meeting-stage";
import { MeetingToolbar, viewOf, type RoomMode, type RoomPanel } from "@/components/meetings/meeting-toolbar";
import { Elapsed, TimerChip } from "@/components/meetings/room-parts";
import { Tooltip } from "@/components/ui/tooltip";
import { WorkspacePanels, type WorkspaceTabId } from "@/components/workspace/workspace-panels";
import { MeetingWorkspaceProvider, useWorkspaceConnection, WorkspaceGate } from "@/components/workspace/workspace-provider";
import type { MeetingPreferences } from "@/lib/meetings/preferences";
import type { HostActionFn, HostInfo } from "@/lib/meetings/use-host-controls";
import { canPreviewOwnScreen, type FloatingReaction, type MeetingEngine } from "@/lib/meetings/use-meeting-engine";
import { useCopyLink } from "@/lib/meetings/share";
import { cn } from "@/lib/utils";
import type { DocumentDTO, StageState, WorkspaceState } from "@/lib/workspace/protocol";

const CanvasBoard = dynamic(() => import("@/components/workspace/canvas-excalidraw"), {
  ssr: false,
  loading: () => <p className="m-auto text-sm text-muted-foreground">Loading the whiteboard…</p>,
});

export type RoomDialog = "devices" | "details" | "record" | "transcript" | "end" | "keys";

export interface LiveRoomProps {
  meetingId: string;
  meetingTitle: string;
  hostName: string;
  engine: MeetingEngine;
  host: HostInfo | null;
  onAction: HostActionFn;
  isHost: boolean;
  /** The organizer or an administrator. */
  hasAuthority: boolean;
  /** Guests came by a link; they don't hand out the meeting's. */
  canShareLink: boolean;
  panel: RoomPanel | null | undefined;
  onPanel: (panel: RoomPanel | null) => void;
  preferences: MeetingPreferences;
  onPreferences: (change: Partial<MeetingPreferences>) => void;
  onDialog: (dialog: RoomDialog) => void;
  onMinimise: (() => void) | null;
  /** The page behind the meeting is being fetched. */
  minimising: boolean;
  /** Only where the camera can do it. */
  blur: { on: boolean } | null;
  onPictureInPicture: (() => void) | null;
  /** Asks this person whether their words may be written down. */
  consent: React.ReactNode;
  ref?: React.Ref<HTMLElement>;
}

export function LiveRoom(props: LiveRoomProps) {
  return (
    <MeetingWorkspaceProvider meetingId={props.meetingId}>
      <Room {...props} />
    </MeetingWorkspaceProvider>
  );
}

function Room(props: LiveRoomProps) {
  const { engine, meetingId, host, preferences, onPanel, onDialog } = props;
  const { participants } = engine;
  const { state: workspace, mutate } = useWorkspaceConnection();
  const section = React.useRef<HTMLElement | null>(null);

  // The kind of meeting suggests a view; after that it is the person's choice.
  const [chosenMode, setMode] = React.useState<RoomMode | null>(null);
  const mode = chosenMode ?? workspace?.workspace.defaultMode ?? "conversation";
  const wide = useMediaQuery("(min-width: 64rem)");
  const panel = props.panel === undefined ? (mode === "collaboration" && wide ? "workspace" : null) : props.panel;
  const [workspaceOpened, setWorkspaceOpened] = React.useState(false);
  if (panel === "workspace" && !workspaceOpened) setWorkspaceOpened(true);
  const [tab, setTab] = React.useState<WorkspaceTabId>("agenda");
  const [pinned, setPinned] = React.useState<string | null>(null);
  const [videoShare, setVideoShare] = React.useState(45);
  const [dismissedStage, setDismissedStage] = React.useState<string | null>(null);
  const [chosenSharer, setChosenSharer] = React.useState<string | null>(null);

  const me = participants.find((person) => person.isLocal);
  const changeMode = (next: RoomMode, layout?: "gallery" | "speaker") => {
    setMode(next);
    setPinned(null);
    if (layout) props.onPreferences({ view: layout });
    if (next === "collaboration") onPanel("workspace");
    else if (panel === "workspace" && mode === "collaboration") onPanel(null);
  };
  const { setChatVisible } = engine;
  const chatVisible = panel === "chat" || (panel === "workspace" && tab === "chat");
  React.useEffect(() => {
    setChatVisible(chatVisible);
    // Behind another page nobody reads it.
    return () => setChatVisible(false);
  }, [chatVisible, setChatVisible]);

  const sharers = participants.filter((person) => person.screenEnabled);
  // One's own whole display can't be shown here without mirroring itself for ever: whoever presents it sees the people instead.
  const watchable = sharers.filter((person) => !person.isLocal || canPreviewOwnScreen(person.screen));
  const sharer = watchable.find((person) => person.identity === chosenSharer) ?? watchable.filter((person) => !person.isLocal).at(-1) ?? watchable[0] ?? null;
  const stage = workspace?.workspace.stage ?? null;
  const stageKey = stage ? `${stage.kind}:${stage.documentId}` : null;
  const stageDoc = stage?.kind === "document" ? (workspace?.documents.find((doc) => doc.id === stage.documentId) ?? null) : null;
  const showsStage = mode === "presentation" && (stage?.kind === "canvas" || stageDoc !== null);
  const isFacilitator = workspace?.permissions.isFacilitator ?? false;
  const present = (next: { kind: "none" | "document" | "canvas"; documentId?: string | null; page?: number }) =>
    void mutate({ type: "facilitate.stage", stage: { documentId: null, page: 1, ...next } });

  const people = () => onPanel("people");
  const toggle = (next: RoomPanel) => onPanel(panel === next ? null : next);
  const hands = participants.filter((person) => person.handRaisedAt && !person.isLocal).length;
  const chat = <MeetingChatPanel meetingId={meetingId} messages={engine.chat} canWrite={engine.canChat} onSend={engine.sendChat} onRetry={engine.retryChat} />;
  const beside = mode === "collaboration" && panel === "workspace";
  const view = viewOf(mode, preferences.view);
  const fullScreen = () => void (document.fullscreenElement ? document.exitFullscreen() : section.current?.requestFullscreen?.()?.catch(() => undefined));

  React.useEffect(() => section.current?.focus({ preventScroll: true }), []);
  const talking = useKeys(section, {
    m: () => void engine.toggleMic(),
    v: () => void engine.toggleCamera(),
    s: () => engine.canShareScreen && void engine.toggleScreenShare(),
    h: engine.toggleHand,
    c: () => toggle("chat"),
    p: () => toggle("people"),
    g: () => changeMode("conversation", preferences.view === "gallery" ? "speaker" : "gallery"),
    w: () => props.onMinimise?.(),
    "?": () => onDialog("keys"),
    escape: () => panel && onPanel(null),
  }, me?.audioEnabled ?? true, engine.setMic);

  return (
    <section
      ref={(element) => {
        section.current = element;
        if (typeof props.ref === "function") props.ref(element);
        else if (props.ref) props.ref.current = element;
      }}
      tabIndex={-1}
      aria-label={`Meeting, ${props.meetingTitle}`}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#0c0e12] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-white outline-none"
    >
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 px-3 sm:px-4 lg:grid lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:px-5 lg:[&>*:last-child]:justify-end [@media(max-height:480px)]:h-11">
        <div className="flex min-w-0 items-center gap-2.5">
          <LogoMark tone="light" className="size-5 shrink-0 max-sm:hidden" />
          <button type="button" onClick={() => onDialog("details")} className="min-w-0 rounded-md text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-white/90" title="Meeting details">
            <h1 className="truncate text-[15px] font-semibold">{props.meetingTitle}</h1>
          </button>
          {host?.locked ? <Lock className="size-3.5 shrink-0 text-amber-200" aria-label="The meeting is locked" /> : null}
          {engine.recordedBy ? (
            <span role="status" className="flex shrink-0 items-center gap-1.5 rounded-md bg-[#d9474c] px-2 py-0.5 text-xs font-semibold" title={`Recorded by ${engine.recordedBy}`}>
              <span className="size-1.5 animate-live-pulse rounded-full bg-white" aria-hidden="true" />
              <span className="max-sm:sr-only">Recording</span>
            </span>
          ) : null}
          {engine.transcribedBy ? (
            <span role="status" className="flex shrink-0 items-center gap-1.5 rounded-md bg-white/12 px-2 py-0.5 text-xs font-semibold" title={`Transcript started by ${engine.transcribedBy}`}>
              <CaptionsIcon className="size-3.5" aria-hidden="true" />
              <span className="max-sm:sr-only">Transcript</span>
            </span>
          ) : null}
        </div>
        <div className="hidden min-w-0 md:block">
          {workspace ? (
            <TopicBar
              state={workspace}
              onOpen={() => {
                setTab("agenda");
                onPanel("workspace");
              }}
            />
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1 text-[13px] text-white/70">
          {workspace?.workspace.facilitatorName ? <span className="mr-2 hidden xl:inline">Facilitator: {workspace.workspace.facilitatorName}</span> : null}
          {workspace?.workspace.timer ? <TimerChip timer={workspace.workspace.timer} /> : null}
          <span className="mx-1.5 xl:hidden"><Elapsed since={engine.join?.startedAtMs ?? null} /></span>
          <button type="button" onClick={() => toggle("people")} className="mr-1 flex h-9 items-center gap-1 rounded-lg px-2 tabular-nums outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/90" aria-label={`${participants.length} in the meeting, show them`}>
            <Users className="size-3.5" aria-hidden="true" />
            {participants.length}
          </button>
          {props.onPictureInPicture ? <HeaderButton icon={PictureInPicture2} label="Keep above other programs" className="max-md:hidden" onClick={props.onPictureInPicture} /> : null}
          {props.onMinimise ? <HeaderButton icon={Minimize2} label="Keep working, meeting in a small window (W)" onClick={props.onMinimise} busy={props.minimising} /> : null}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 gap-3 px-2 sm:px-4 lg:px-5">
        <div className={cn("relative flex min-h-0 min-w-0 flex-1", beside && "lg:flex-none")} style={beside && wide ? { width: `${videoShare}%` } : undefined}>
          <MeetingStage
            engine={engine}
            view={mode === "conversation" ? preferences.view : "speaker"}
            pinned={pinned}
            onPin={setPinned}
            hideSelf={preferences.hideSelf}
            sharers={watchable}
            shownSharer={sharer}
            onSharer={setChosenSharer}
            onPeople={people}
            document={
              showsStage && !sharer ? (
                <SharedStage stage={stage!} doc={stageDoc} canSteer={isFacilitator} onPage={(page) => present({ kind: "document", documentId: stage!.documentId, page })} onStop={() => present({ kind: "none" })} />
              ) : null
            }
          >
            <Reactions reactions={engine.reactions} />
            {engine.status === "idle" || engine.status === "connecting" ? <p role="status" className="absolute inset-0 flex items-center justify-center text-sm text-white/70">Connecting…</p> : null}
            <div className="pointer-events-none absolute left-2 top-2 z-20 flex flex-col items-start gap-1.5 [&>*]:pointer-events-auto">
              <MeetingNews engine={engine} />
              <HandQueue participants={participants} onOpen={people} />
            </div>
            <div className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center px-2">
              <MeetingNotices engine={engine} self={me} host={panel === "people" ? null : host} onAction={props.onAction} look="stage" className="max-w-md" />
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex flex-col items-center gap-2 px-3 [&>*]:pointer-events-auto">
              {talking ? <p role="status" className="rounded-full bg-brand-600 px-4 py-1.5 text-[13px] font-semibold shadow-lg">Talking while you hold the space bar</p> : null}
              {props.consent}
              {me?.screenEnabled && sharer !== me ? (
                <p role="status" className="flex items-center gap-3 rounded-full bg-brand-600 py-1.5 pl-4 pr-1.5 text-[13px] font-medium shadow-lg">
                  {sharer ? "Everyone sees your screen too" : "Everyone sees your screen"}
                  <button type="button" onClick={() => void engine.stopShare()} className="rounded-full bg-white px-3 py-1 font-semibold text-[#14161c] outline-none hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white">Stop sharing</button>
                </p>
              ) : null}
              {preferences.captions ? <Captions engine={engine} /> : null}
              {participants.length === 1 && !sharer && !showsStage && engine.status === "connected" ? <AloneHint meetingId={meetingId} canShareLink={props.canShareLink} /> : null}
              {mode === "presentation" && !sharer && !showsStage ? (
                <p className="rounded-xl bg-[#1a1d24]/95 px-3.5 py-2 text-center text-xs text-white/75 ring-1 ring-white/10">
                  Nothing is being presented. {isFacilitator ? "Open the workspace to present a document or the whiteboard, or share your screen." : "It shows here as soon as someone starts."}
                </p>
              ) : null}
              {stage && stageKey !== dismissedStage && !sharer && mode !== "presentation" ? (
                <div role="status" className="flex max-w-full items-center gap-3 rounded-xl bg-white px-3.5 py-2 text-xs text-[#14161c]">
                  <span className="min-w-0 truncate">{stage.presenterName || "The facilitator"} is presenting {stage.kind === "canvas" ? "the whiteboard" : (stageDoc?.name ?? "a document")}</span>
                  <button type="button" onClick={() => changeMode("presentation")} className="shrink-0 font-semibold underline">Watch</button>
                  <button type="button" onClick={() => setDismissedStage(stageKey)} aria-label="Dismiss" className="shrink-0"><X className="size-3.5" aria-hidden="true" /></button>
                </div>
              ) : null}
              {workspace ? <ActivityToast state={workspace} /> : null}
              {panel === "chat" ? null : <ChatPreview engine={engine} onOpen={() => onPanel("chat")} />}
            </div>
          </MeetingStage>
        </div>

        {beside && wide ? <Divider value={videoShare} onChange={setVideoShare} /> : null}

        <aside
          aria-label={panel ? { chat: "Chat", people: "People", workspace: "Workspace" }[panel] : undefined}
          className={cn(
            "absolute inset-x-2 bottom-0 top-0 z-30 flex-col overflow-hidden rounded-2xl bg-background text-foreground sm:inset-x-4 md:left-auto md:w-[min(26rem,70%)] lg:static lg:inset-auto lg:z-auto",
            panel ? "flex max-lg:animate-slide-up" : "hidden",
            beside ? "lg:w-auto lg:min-w-0 lg:flex-1" : panel === "workspace" ? "lg:w-[28rem] lg:shrink-0" : "lg:w-[21rem] lg:shrink-0",
          )}
        >
          <div className="flex h-11 shrink-0 items-center justify-between border-b pl-4 pr-2">
            <h2 className="text-[13px] font-semibold">{panel === "chat" ? "Chat" : panel === "people" ? `People (${participants.length})` : "Workspace"}</h2>
            <button type="button" onClick={() => onPanel(null)} aria-label="Close panel" className="flex size-9 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-surface-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand-500/70 max-md:size-11">
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          {panel === "chat" ? chat : null}
          {panel === "people" ? <MeetingParticipantsPanel meetingId={meetingId} participants={participants} host={host} hasAuthority={props.hasAuthority} canShareLink={props.canShareLink} onAction={props.onAction} /> : null}
          {workspaceOpened ? (
            // Stays in place while another panel is open, so nothing typed is lost.
            <div className={cn("min-h-0 flex-1 flex-col", panel === "workspace" ? "flex" : "hidden")}>
              <WorkspaceGate>
                {isFacilitator && tab === "canvas" && stage?.kind !== "canvas" ? (
                  <button
                    type="button"
                    onClick={() => {
                      present({ kind: "canvas" });
                      changeMode("presentation");
                    }}
                    className="flex items-center justify-center gap-1.5 border-b py-1.5 text-xs font-medium text-brand-700 hover:bg-surface"
                  >
                    <Presentation className="size-3.5" aria-hidden="true" /> Present the whiteboard to everyone
                  </button>
                ) : null}
                <WorkspacePanels
                  activeTab={tab}
                  onTabChange={setTab}
                  chatSlot={chat}
                  onStageDocument={
                    isFacilitator
                      ? (doc) => {
                          present({ kind: "document", documentId: doc.id });
                          changeMode("presentation");
                        }
                      : undefined
                  }
                />
              </WorkspaceGate>
            </div>
          ) : null}
        </aside>
      </div>

      <footer className="shrink-0 px-2 pb-[calc(0.625rem+env(safe-area-inset-bottom))] pt-3 sm:px-4 lg:px-5 [@media(max-height:480px)]:pt-1.5">
        <MeetingToolbar
          engine={engine}
          isHost={props.isHost}
          hasAuthority={props.hasAuthority}
          attention={(host?.waiting.length ?? 0) + hands}
          mode={mode}
          layout={preferences.view}
          onView={changeMode}
          panel={panel}
          onTogglePanel={toggle}
          hideSelf={preferences.hideSelf}
          onHideSelf={(hideSelf) => props.onPreferences({ hideSelf })}
          blur={props.blur}
          onBlur={(blur) => props.onPreferences({ blur })}
          showCaptions={preferences.captions}
          onShowCaptions={(captions) => props.onPreferences({ captions })}
          onTranscript={() => onDialog("transcript")}
          onRecord={() => (engine.recording === "on" ? void engine.stopRecording() : onDialog("record"))}
          onEnd={() => onDialog("end")}
          onOpenDevices={() => onDialog("devices")}
          onOpenDetails={() => onDialog("details")}
          onOpenKeys={() => onDialog("keys")}
          onMinimise={props.onMinimise}
          onPictureInPicture={props.onPictureInPicture}
          onFullScreen={fullScreen}
          status={
            <p className="flex items-center gap-2.5 pl-1 text-[13px] text-white/70">
              <Elapsed since={engine.join?.startedAtMs ?? null} />
              <span className="truncate">Hosted by {props.hostName}</span>
            </p>
          }
        />
        <span className="sr-only" role="status">{view.label} view</span>
      </footer>
    </section>
  );
}

function HeaderButton({ icon: Icon, label, onClick, busy = false, className }: { icon: LucideIcon; label: string; onClick: () => void; busy?: boolean; className?: string }) {
  return (
    <Tooltip content={label} side="bottom">
      <button type="button" onClick={onClick} disabled={busy} aria-busy={busy} aria-label={label.replace(/ \(.\)$/, "")} className={cn("flex size-11 shrink-0 items-center justify-center rounded-lg text-white/80 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/90 md:size-9", className)}>{busy ? <Loader2 className="size-[18px] animate-spin" aria-hidden="true" /> : <Icon className="size-[18px]" aria-hidden="true" />}</button>
    </Tooltip>
  );
}

/* ── Keyboard ───────────────────────────────────────────────────────────────── */

/** Single keys, as long as nobody is typing. Holding the space bar talks. */
function useKeys(section: React.RefObject<HTMLElement | null>, keys: Record<string, () => unknown>, micOn: boolean, setMic: (on: boolean) => Promise<void>): boolean {
  const [talking, setTalking] = React.useState(false);
  const latest = React.useRef({ keys, micOn, setMic });
  React.useEffect(() => {
    latest.current = { keys, micOn, setMic };
  });
  React.useEffect(() => {
    let held = false;
    const typing = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      // Open dialogs and menus have keys of their own. Closed ones may still be in the page.
      if (document.querySelector(":is([role=dialog],[role=alertdialog],[role=menu],[role=listbox])[data-state=open]")) return true;
      return target !== document.body && (!section.current?.contains(target) || target.closest("input,textarea,select,[contenteditable=true],.excalidraw") !== null);
    };
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || typing(event)) return;
      if (event.key === " ") {
        // On a button the space bar presses it.
        if ((event.target as HTMLElement).closest("button,a,[role=separator],[role=tab],[role=region]")) return;
        event.preventDefault();
        if (event.repeat || latest.current.micOn) return;
        held = true;
        setTalking(true);
        void latest.current.setMic(true);
        return;
      }
      if (event.repeat) return;
      const run = latest.current.keys[event.key.toLowerCase()];
      if (!run) return;
      event.preventDefault();
      run();
    };
    const release = () => {
      if (!held) return;
      held = false;
      setTalking(false);
      void latest.current.setMic(false);
    };
    const up = (event: KeyboardEvent) => event.key === " " && release();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    // Letting go outside of the window is not reported.
    window.addEventListener("blur", release);
    return () => {
      release();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
    };
  }, [section]);
  return talking;
}

/* ── The agenda, always in sight ────────────────────────────────────────────── */

/** What is being discussed and how far the meeting is. Opens the agenda. */
function TopicBar({ state, onOpen }: { state: WorkspaceState; onOpen: () => void }) {
  const { agenda } = state;
  if (agenda.length === 0) return null;
  const index = agenda.findIndex((item) => item.id === state.workspace.activeAgendaItemId);
  const active = index >= 0 ? agenda[index]! : null;
  const upNext = agenda.find((item) => item.status === "planned");
  if (!active && !upNext) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={active ? `Topic ${index + 1} of ${agenda.length}: ${active.title}. Open the agenda` : `First topic: ${upNext!.title}. Open the agenda`}
      className="hidden min-w-0 max-w-[30rem] items-center gap-3 rounded-xl px-3 py-1.5 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 md:flex"
    >
      <span className="flex shrink-0 gap-1" aria-hidden="true">
        {agenda.slice(0, 10).map((item) => (
          <span key={item.id} className={cn("h-1.5 rounded-full transition-all", item.id === active?.id ? "w-6 bg-[#9db0ff]" : item.status === "done" ? "w-3 bg-white/60" : "w-3 bg-white/20")} />
        ))}
      </span>
      <span className="min-w-0 truncate text-[13px] font-medium">
        {active ? null : <span className="font-normal text-white/60">First: </span>}
        {(active ?? upNext)!.title}
      </span>
      {active?.presenterName ? <span className="hidden shrink-0 text-[13px] text-white/60 xl:inline">{active.presenterName}</span> : null}
    </button>
  );
}

/** Nobody else is here yet: the link is what you need. */
function AloneHint({ meetingId, canShareLink }: { meetingId: string; canShareLink: boolean }) {
  const { copied, problem, copy } = useCopyLink(meetingId);
  return (
    <div className="flex w-fit max-w-full items-center gap-4 rounded-xl bg-[#1a1d24]/95 px-4 py-2.5 text-[13px] ring-1 ring-white/10">
      <p className="min-w-0" role={problem ? "alert" : undefined}>{problem ?? (canShareLink ? "You're the only one here" : "Nobody else is here yet")}</p>
      {canShareLink ? <button type="button" onClick={copy} className="-mr-1.5 shrink-0 rounded-lg bg-white px-3 py-1.5 font-semibold text-[#14161c] outline-none hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white/70">
        {copied ? "Link copied" : "Copy the link"}
      </button> : null}
    </div>
  );
}

/** The newest message for a moment, so nobody has to keep the chat open. */
function ChatPreview({ engine, onOpen }: { engine: MeetingEngine; onOpen: () => void }) {
  const latest = engine.chat.at(-1);
  const unread = engine.unreadChatCount;
  const [seen, setSeen] = React.useState<string | null>(latest?.id ?? null);
  const fresh = latest && !latest.mine && unread > 0 && latest.id !== seen ? latest : null;
  const id = fresh?.id;
  React.useEffect(() => {
    if (!id) return;
    const timer = window.setTimeout(() => setSeen(id), 6000);
    return () => window.clearTimeout(timer);
  }, [id]);
  if (!fresh) return null;
  return (
    <button key={fresh.id} type="button" onClick={onOpen} className="max-w-sm self-end rounded-xl bg-[#2a2e38] px-3.5 py-2 text-left text-[13px] leading-5 shadow-lg ring-1 ring-white/10 outline-none animate-slide-up hover:bg-[#343946] focus-visible:ring-2 focus-visible:ring-white/90">
      <span className="block font-semibold">{fresh.participant.name}</span>
      <span className="line-clamp-2 text-white/85">{fresh.body}</span>
    </button>
  );
}

/* ── What is presented ──────────────────────────────────────────────────────── */

function SharedStage({ stage, doc, canSteer, onPage, onStop }: { stage: StageState; doc: DocumentDTO | null; canSteer: boolean; onPage: (page: number) => void; onStop: () => void }) {
  const isPdf = doc?.mimeType.startsWith("application/pdf") ?? false;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-background text-foreground">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3 text-xs">
        <p className="min-w-0 flex-1 truncate font-semibold">
          {doc?.name ?? "Whiteboard"}
          <span className="font-normal text-muted-foreground"> · {stage.presenterName}</span>
        </p>
        {isPdf ? (
          <span className="flex items-center gap-1">
            {canSteer ? (
              <button type="button" aria-label="Previous page" disabled={stage.page <= 1} onClick={() => onPage(stage.page - 1)} className="rounded-md p-1 hover:bg-surface-strong disabled:opacity-40">
                <ChevronLeft className="size-4" aria-hidden="true" />
              </button>
            ) : null}
            <span className="tabular-nums">Page {stage.page}</span>
            {canSteer ? (
              <button type="button" aria-label="Next page" onClick={() => onPage(stage.page + 1)} className="rounded-md p-1 hover:bg-surface-strong">
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
            ) : null}
          </span>
        ) : null}
        {canSteer ? (
          <button type="button" onClick={onStop} className="rounded-md border px-2 py-1 font-medium hover:bg-surface-strong">
            Stop presenting
          </button>
        ) : null}
      </div>
      {!doc ? (
        <CanvasBoard />
      ) : doc.mimeType.startsWith("image/") ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={doc.url} alt={doc.name} className="min-h-0 flex-1 bg-surface-strong object-contain" />
      ) : (
        // The page is part of the key: the viewer reads it only when it opens.
        <iframe key={stage.page} src={isPdf ? `${doc.url}#page=${stage.page}` : doc.url} title={doc.name} className="min-h-0 w-full flex-1 bg-white" />
      )}
    </div>
  );
}

/* ── Small parts ────────────────────────────────────────────────────────────── */

function Reactions({ reactions }: { reactions: FloatingReaction[] }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-live="polite">
      {reactions.map((reaction) => (
        <span
          key={reaction.id}
          className="absolute bottom-6 flex flex-col items-center text-3xl motion-safe:animate-[reaction-float_3.8s_ease-out_forwards]"
          style={{ left: `${10 + (reaction.at % 75)}%` }}
        >
          {reaction.emoji}
          <span className="rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-medium">{reaction.name}</span>
        </span>
      ))}
    </div>
  );
}

function Divider({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const clamp = (next: number) => Math.min(75, Math.max(25, next));
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Width of the video"
      aria-valuenow={Math.round(value)}
      aria-valuemin={25}
      aria-valuemax={75}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") onChange(clamp(value - 5));
        if (event.key === "ArrowRight") onChange(clamp(value + 5));
      }}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const box = event.currentTarget.parentElement!.getBoundingClientRect();
        onChange(clamp(((event.clientX - box.left) / box.width) * 100));
      }}
      className="w-1.5 shrink-0 cursor-col-resize touch-none rounded-full bg-white/10 transition-colors hover:bg-white/30 focus-visible:bg-white/50 focus-visible:outline-none"
    />
  );
}

/** Says briefly what someone else just did in the workspace. */
function ActivityToast({ state }: { state: WorkspaceState }) {
  const latest = state.timeline[0];
  const [seen, setSeen] = React.useState(latest?.id);
  const fresh = latest && latest.id !== seen && latest.actorName !== state.permissions.actorName ? latest : null;
  React.useEffect(() => {
    if (!latest || latest.id === seen) return;
    const timer = window.setTimeout(() => setSeen(latest.id), 4000);
    return () => window.clearTimeout(timer);
  }, [latest, seen]);
  if (!fresh) return null;
  return (
    <p role="status" className="max-w-xs self-start truncate rounded-xl bg-[#1a1d24] px-3.5 py-2 text-xs text-white/85 ring-1 ring-white/10 animate-slide-up">
      <span className="font-semibold">{fresh.actorName || "MeetingOS"}</span> {fresh.text}
    </p>
  );
}
