"use client";

/**
 * The MeetingOS Live Room — one integrated environment where people meet,
 * discuss, present, collaborate and decide, without leaving the meeting.
 *
 * Three room modes (instantly switchable, state-preserving):
 * - Conversation: video first (gallery/speaker), workspace as a drawer.
 * - Collaboration: live video beside the shared workspace (resizable).
 * - Presentation: the shared material on stage, participants as a strip.
 *
 * The media experience from Phase 4 is fully preserved — the video area is
 * a single persistent container that changes size between modes, so video
 * tiles (and their LiveKit tracks) are never unmounted or interrupted by a
 * mode switch.
 */

import * as React from "react";
import { Loader2, Lock, MonitorUp, PanelRightClose, ShieldCheck, Signal, Users, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { MeetingToolbar, type MeetingLayout, type RoomMode } from "@/components/meetings/meeting-toolbar";
import { MeetingChatPanel } from "@/components/meetings/meeting-chat-panel";
import { MeetingParticipantsPanel, type WaitingGuest } from "@/components/meetings/meeting-participants-panel";
import { VideoTile } from "@/components/meetings/video-tile";
import { useMeetingEngine } from "@/lib/meetings/use-meeting-engine";
import { Track, type ConnectionQuality } from "livekit-client";
import { cn } from "@/lib/utils";
import {
  MeetingWorkspaceProvider,
  useWorkspace,
} from "@/components/workspace/workspace-provider";
import {
  WorkspacePanels,
  type WorkspaceTabId,
} from "@/components/workspace/workspace-panels";
import type { WorkspaceState } from "@/lib/workspace/protocol";
import dynamic from "next/dynamic";

const CanvasBoard = dynamic(() => import("@/components/workspace/canvas-excalidraw"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading the whiteboard…</div>,
});

export interface LiveRoomProps {
  meetingId: string;
  meetingTitle: string;
  isGuest: boolean;
  locked: boolean;
  waitingGuests: WaitingGuest[];
  engine: ReturnType<typeof useMeetingEngine>;
  onHostAction: (action: string, extra?: Record<string, unknown>) => void;
  onLeave: (endForEveryone: boolean) => void;
  onOpenDevices: () => void;
  onOpenDetails: () => void;
  onRecordConsent: () => void;
  joinLinkUrl: string;
}

export function LiveRoom(props: LiveRoomProps) {
  return (
    <MeetingWorkspaceProvider meetingId={props.meetingId} initial={null}>
      <LiveRoomInner {...props} />
    </MeetingWorkspaceProvider>
  );
}

function LiveRoomInner(props: LiveRoomProps) {
  const { engine } = props;
  const { state: ws, status: wsStatus } = useWorkspace();

  const [roomMode, setRoomMode] = React.useState<RoomMode>(ws.workspace.defaultMode);
  const [layout, setLayout] = React.useState<MeetingLayout>("gallery");
  const [workspaceOpen, setWorkspaceOpen] = React.useState(roomMode === "collaboration");
  const [workspaceTab, setWorkspaceTab] = React.useState<WorkspaceTabId | "chat">(
    roomMode === "collaboration" ? "agenda" : "notes",
  );
  const [chatOpen, setChatOpen] = React.useState(false);
  const [participantsOpen, setParticipantsOpen] = React.useState(false);
  const [pinnedId, setPinnedId] = React.useState<string | null>(null);
  const [splitRatio, setSplitRatio] = React.useState(0.52);
  const [stageNotice, setStageNotice] = React.useState<string | null>(null);

  const isHost = props.engine.participants.find((p) => p.isLocal)?.role === "host"
    || props.engine.participants.find((p) => p.isLocal)?.role === "cohost";
  const local = engine.participants.find((p) => p.isLocal);
  const activeSpeaker = engine.participants.find((p) => p.identity === engine.activeSpeakerId);
  const screenSharer = engine.participants.find((p) => p.screenEnabled);

  // The shared stage (facilitator-controlled) or a live screen share.
  const stage = ws.workspace.stage;
  const stageDoc = stage?.kind === "document" ? ws.documents.find((doc) => doc.id === stage.documentId) ?? null : null;
  const stageActive =
    Boolean(screenSharer) || (roomMode === "presentation" && (stage?.kind === "document" || stage?.kind === "canvas"));

  // Suggest (never force) the presentation mode when someone starts presenting.
  const lastStageKind = React.useRef<string>(stage?.kind ?? "none");
  React.useEffect(() => {
    if (stage?.kind && stage.kind !== "none" && stage.kind !== lastStageKind.current) {
      lastStageKind.current = stage.kind;
      if (roomMode !== "presentation") {
        setStageNotice(`${stage.presenterName || "The facilitator"} is presenting — switch to Presentation to follow along.`);
      }
    }
    if (!stage?.kind || stage.kind === "none") lastStageKind.current = "none";
  }, [stage?.kind, stage?.presenterName, roomMode]);

  // Present a document straight from the Documents panel (facilitator).
  const handleStageDocument = React.useCallback(
    (document: WorkspaceState["documents"][number]) => {
      if (!ws.permissions.isFacilitator) return;
      void fetch(`/api/meetings/${props.meetingId}/workspace/ops`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "facilitate.stage",
          stage: { kind: "document", documentId: document.id, page: 1, presenterName: ws.permissions.actorName },
        }),
      }).catch(() => undefined);
      setRoomMode("presentation");
      setWorkspaceOpen(false);
    },
    [ws.permissions, props.meetingId],
  );

  const handleTabChange = React.useCallback((tab: WorkspaceTabId | "chat") => {
    setWorkspaceTab(tab);
    if (tab === "chat") setChatOpen(true);
  }, []);

  // Mode switch keeps all panels mounted; the workspace opens by default in
  // collaboration and closes (as a drawer) otherwise.
  function switchMode(mode: RoomMode) {
    setRoomMode(mode);
    if (mode === "collaboration") setWorkspaceOpen(true);
  }

  const elapsedMs = useElapsed(true);
  const participants = engine.participants;

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col bg-slate-950 text-white">
      {/* ---------------- header ---------------- */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-sm font-semibold">{props.meetingTitle}</h1>
          <Badge variant="outline" className="hidden border-white/15 bg-white/5 text-white/70 sm:inline-flex">
            {ws.meeting.meetingKind.replace("-", " ")}
          </Badge>
          {props.locked ? (
            <Badge variant="outline" className="gap-1 border-amber-400/40 bg-amber-400/10 text-amber-200">
              <Lock className="size-3" aria-hidden="true" /> Locked
            </Badge>
          ) : null}
          {ws.workspace.facilitatorName ? (
            <Badge variant="outline" className="hidden border-sky-400/40 bg-sky-400/10 text-sky-200 md:inline-flex">
              {ws.workspace.facilitatorName} facilitating
            </Badge>
          ) : null}
          {engine.recording || engine.remoteRecording ? (
            <span
              role="status"
              className="flex items-center gap-1.5 rounded-full bg-red-500/90 px-2.5 py-0.5 text-xs font-bold tracking-wide text-white"
            >
              <span className="size-2 animate-pulse rounded-full bg-white" aria-hidden="true" />
              REC
            </span>
          ) : null}
          {props.waitingGuests.length > 0 && isHost ? (
            <button
              type="button"
              onClick={() => setParticipantsOpen(true)}
              className="rounded-full bg-amber-400/15 px-2.5 py-0.5 text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              {props.waitingGuests.length} waiting
            </button>
          ) : null}
          {wsStatus === "reconnecting" ? (
            <span className="flex items-center gap-1 text-xs font-medium text-amber-300">
              <Loader2 className="size-3 animate-spin" aria-hidden="true" /> syncing…
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-3 text-xs text-white/70">
          {ws.workspace.timer ? <TimerChip /> : null}
          <span className="tabular-nums">{formatElapsed(elapsedMs)}</span>
          <span className="flex items-center gap-1">
            <Users className="size-3.5" aria-hidden="true" />
            {participants.length}
          </span>
          <span className="hidden items-center gap-1 sm:flex">
            <Signal className="size-3.5" aria-hidden="true" />
            {connectionLabel(participants)}
          </span>
        </div>
      </div>

      {/* ---------------- body ---------------- */}
      <div className="relative flex min-h-0 flex-1 gap-2 px-2 pb-2 sm:px-4">
        {/* presentation stage (appears in presentation mode / screen share) */}
        {stageActive ? (
          <div className="flex min-w-0 flex-1 flex-col">
            {screenSharer ? (
              <ScreenShareStage
                sharer={screenSharer}
                attachVideo={engine.attachVideo}
              />
            ) : stage?.kind === "document" && stageDoc ? (
              <DocumentStage doc={stageDoc} page={stage.page} />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-white">
                <CanvasBoard />
              </div>
            )}
          </div>
        ) : null}

        {/* the persistent media column — never unmounted across modes */}
        <div
          className={cn(
            "relative flex min-h-0 min-w-0 flex-col gap-2",
            stageActive
              ? "w-40 shrink-0 lg:w-48" // participant strip while presenting
              : roomMode === "collaboration"
                ? "min-w-0 shrink-0"
                : "flex-1",
          )}
          style={
            roomMode === "collaboration" && !stageActive
              ? { flexBasis: `${Math.round(splitRatio * 100)}%` }
              : undefined
          }
        >
          <ReactionOverlay reactions={engine.reactions} />

          {engine.status === "reconnecting" ? (
            <div className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-amber-500/95 px-4 py-1.5 text-xs font-semibold text-amber-950 shadow-lg">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              Reconnecting…
            </div>
          ) : null}

          {engine.moderationNotice ? (
            <div className="absolute left-1/2 top-3 z-20 flex max-w-md -translate-x-1/2 items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-medium text-slate-900 shadow-lg">
              <ShieldCheck className="size-4 shrink-0 text-brand-600" aria-hidden="true" />
              <span className="flex-1">{engine.moderationNotice}</span>
              <button type="button" className="font-semibold underline" onClick={engine.dismissModerationNotice}>
                Dismiss
              </button>
            </div>
          ) : null}

          {stageActive ? (
            <ParticipantStrip
              tiles={participants}
              attachVideo={engine.attachVideo}
            />
          ) : roomMode === "collaboration" ? (
            <CollaborationVideoArea
              tiles={participants}
              attachVideo={engine.attachVideo}
              spotlightId={pinnedId ?? activeSpeaker?.identity ?? local?.identity ?? null}
              onTogglePin={(identity) => setPinnedId((current) => (current === identity ? null : identity))}
            />
          ) : (
            <ConversationStage
              tiles={participants}
              attachVideo={engine.attachVideo}
              layout={layout}
              pinnedId={pinnedId}
              onTogglePin={(identity) => setPinnedId((current) => (current === identity ? null : identity))}
              spotlightId={pinnedId ?? activeSpeaker?.identity ?? local?.identity ?? null}
            />
          )}

          {engine.cameraError || engine.micError || engine.screenError || engine.recordingError ? (
            <div className="pointer-events-none absolute bottom-2 left-2 z-20 max-w-sm space-y-1.5">
              {[engine.cameraError, engine.micError, engine.screenError, engine.recordingError]
                .filter(Boolean)
                .map((message) => (
                  <div
                    key={message}
                    role="status"
                    className="pointer-events-auto rounded-xl bg-slate-900/95 px-3 py-2 text-xs text-amber-200 ring-1 ring-white/10"
                  >
                    {message}
                  </div>
                ))}
            </div>
          ) : null}
        </div>

        {/* collaboration workspace (resizable side-by-side) */}
        {roomMode === "collaboration" && workspaceOpen ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize workspace"
              onPointerDown={(event) => {
                event.preventDefault();
                const startX = event.clientX;
                const startRatio = splitRatio;
                const container = (event.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                const move = (moveEvent: PointerEvent) => {
                  const next = startRatio + (moveEvent.clientX - startX) / container.width;
                  setSplitRatio(Math.min(0.85, Math.max(0.25, next)));
                };
                const up = () => {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", up);
                };
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", up);
              }}
              className="w-1 shrink-0 cursor-col-resize rounded-full bg-white/10 transition-colors hover:bg-brand-500/60"
            />
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-background text-slate-900 ring-1 ring-white/10">
              <button
                type="button"
                onClick={() => setWorkspaceOpen(false)}
                className="flex h-8 shrink-0 items-center justify-end gap-1.5 border-b bg-slate-50 px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
              >
                <PanelRightClose className="size-3.5" aria-hidden="true" />
                Close workspace
              </button>
              <WorkspacePanels
                activeTab={workspaceTab}
                onTabChange={handleTabChange}
                chatSlot={<MeetingChatPanel messages={engine.chat} onSend={(body) => void engine.sendChat(body)} />}
                onStageDocument={handleStageDocument}
              />
            </div>
          </>
        ) : null}

        {/* conversation-mode workspace drawer */}
        {roomMode !== "collaboration" && workspaceOpen ? (
          <div className="absolute bottom-0 right-0 top-0 z-30 flex w-[min(30rem,92vw)] flex-col overflow-hidden rounded-xl bg-background text-slate-900 shadow-2xl ring-1 ring-white/10">
            <div className="flex items-center justify-between border-b bg-slate-50 px-2 pl-3">
              <p className="text-xs font-semibold">Meeting workspace</p>
              <button
                type="button"
                onClick={() => setWorkspaceOpen(false)}
                aria-label="Close workspace"
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <WorkspacePanels
              activeTab={workspaceTab}
              onTabChange={handleTabChange}
              chatSlot={<MeetingChatPanel messages={engine.chat} onSend={(body) => void engine.sendChat(body)} />}
              onStageDocument={handleStageDocument}
            />
          </div>
        ) : null}

        {/* Phase 4 side panels (chat / participants) in conversation mode */}
        {roomMode === "conversation" && (chatOpen || participantsOpen) ? (
          <aside className="hidden w-80 shrink-0 overflow-hidden rounded-xl bg-white text-slate-900 ring-1 ring-white/10 lg:flex">
            {participantsOpen ? (
              <MeetingParticipantsPanel
                participants={participants}
                waiting={props.waitingGuests}
                isHost={Boolean(isHost)}
                locked={props.locked}
                onAdmit={(id) => props.onHostAction("admit", { admissionId: id })}
                onDeny={(id) => props.onHostAction("deny", { admissionId: id })}
                onAdmitAll={() => props.onHostAction("admit-all")}
                onMuteRequest={(identity) => void engine.sendChat(`[mute request: ${identity}]`)}
                onRemove={(identity) => props.onHostAction("remove", { participantId: identityToParticipantId(identity) })}
                onPromote={(identity) => props.onHostAction("promote", { participantId: identityToParticipantId(identity) })}
                onDemote={(identity) => props.onHostAction("demote", { participantId: identityToParticipantId(identity) })}
                onToggleLock={() => props.onHostAction(props.locked ? "unlock" : "lock")}
              />
            ) : (
              <MeetingChatPanel messages={engine.chat} onSend={(body) => void engine.sendChat(body)} />
            )}
          </aside>
        ) : null}
      </div>

      {/* stage suggestion toast (never rearranges without consent) */}
      {stageNotice ? (
        <div className="pointer-events-auto fixed bottom-24 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-medium text-slate-900 shadow-2xl">
          <MonitorUp className="size-4 text-brand-600" aria-hidden="true" />
          {stageNotice}
          <button
            type="button"
            onClick={() => {
              setStageNotice(null);
              setRoomMode("presentation");
            }}
            className="ml-1 rounded-md bg-brand-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-brand-500"
          >
            View presentation
          </button>
          <button type="button" onClick={() => setStageNotice(null)} className="text-muted-foreground hover:text-foreground">
            Dismiss
          </button>
        </div>
      ) : null}

      {/* activity toasts */}
      <ActivityToasts />

      {/* ---------------- toolbar ---------------- */}
      <div className="pointer-events-none flex shrink-0 justify-center px-4 pb-4">
        <MeetingToolbar
          micEnabled={Boolean(local?.audioEnabled)}
          cameraEnabled={Boolean(local?.videoEnabled)}
          screenSharing={Boolean(local?.screenEnabled)}
          handRaised={engine.handRaisedIds.has(local?.identity ?? "")}
          chatOpen={chatOpen}
          unreadChatCount={engine.unreadChatCount}
          participantsOpen={participantsOpen}
          isHost={Boolean(isHost)}
          layout={layout}
          roomMode={roomMode}
          onRoomModeChange={switchMode}
          workspaceOpen={workspaceOpen}
          onToggleWorkspace={() => setWorkspaceOpen((open) => !open)}
          recording={engine.recording}
          onToggleRecording={props.onRecordConsent}
          onToggleMic={() => void engine.toggleMic()}
          onToggleCamera={() => void engine.toggleCamera()}
          onToggleScreenShare={() => void engine.toggleScreenShare()}
          onToggleHand={() => engine.toggleHand()}
          onToggleChat={() => {
            setChatOpen((open) => !open);
            if (!chatOpen) engine.setUnreadChatCount(0);
            if (participantsOpen) setParticipantsOpen(false);
          }}
          onToggleParticipants={() => {
            setParticipantsOpen((open) => !open);
            if (chatOpen) setChatOpen(false);
          }}
          onLayoutChange={setLayout}
          onReaction={(emoji) => engine.sendReaction(emoji)}
          onLeave={() => void engine.leave(false)}
          onEndForEveryone={() => void engine.leave(true)}
          onOpenDevices={props.onOpenDevices}
          onOpenDetails={props.onOpenDetails}
        />
      </div>

    </div>
  );
}

// ---------------------------------------------------------------------------
// Mode stages
// ---------------------------------------------------------------------------

function ConversationStage({
  tiles,
  attachVideo,
  layout,
  pinnedId,
  onTogglePin,
  spotlightId,
}: {
  tiles: ReturnType<typeof useMeetingEngine>["participants"];
  attachVideo: (identity: string, element: HTMLVideoElement | null, source?: Track.Source) => void;
  layout: MeetingLayout;
  pinnedId: string | null;
  onTogglePin: (identity: string) => void;
  spotlightId: string | null;
}) {
  const spotlight = tiles.find((tile) => tile.identity === spotlightId) ?? null;
  const strip = tiles.filter((tile) => tile.identity !== spotlightId);

  if (layout === "speaker" && spotlight) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <VideoTile
          {...spotlight}
          attachVideo={attachVideo}
          className="min-h-0 flex-1"
          onTogglePin={() => onTogglePin(spotlight.identity)}
        />
        {strip.length > 0 ? (
          <div className="flex h-28 shrink-0 gap-2 overflow-x-auto pb-1">
            {strip.map((tile) => (
              <VideoTile
                key={tile.identity}
                {...tile}
                attachVideo={attachVideo}
                className="aspect-video h-full shrink-0"
                onTogglePin={() => onTogglePin(tile.identity)}
              />
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  const count = tiles.length;
  return (
    <div
      className="grid min-h-0 flex-1 gap-2"
      style={{
        gridTemplateColumns: `repeat(${Math.min(count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : 4, count || 1)}, minmax(0, 1fr))`,
        gridAutoRows: "1fr",
      }}
    >
      {tiles.map((tile) => (
        <VideoTile
          key={tile.identity}
          {...tile}
          attachVideo={attachVideo}
          pinned={pinnedId === tile.identity}
          onTogglePin={() => onTogglePin(tile.identity)}
        />
      ))}
    </div>
  );
}

function CollaborationVideoArea({
  tiles,
  attachVideo,
  spotlightId,
  onTogglePin,
}: {
  tiles: ReturnType<typeof useMeetingEngine>["participants"];
  attachVideo: (identity: string, element: HTMLVideoElement | null, source?: Track.Source) => void;
  spotlightId: string | null;
  onTogglePin: (identity: string) => void;
}) {
  const spotlight = tiles.find((tile) => tile.identity === spotlightId) ?? null;
  const strip = tiles.filter((tile) => tile.identity !== spotlightId);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {spotlight ? (
        <VideoTile
          {...spotlight}
          attachVideo={attachVideo}
          className="min-h-0 flex-[3]"
          onTogglePin={() => onTogglePin(spotlight.identity)}
        />
      ) : null}
      {strip.length > 0 ? (
        <div className="grid shrink-0 grid-cols-3 gap-1.5" style={{ flex: strip.length > 2 ? "1.2" : "0 0 auto" }}>
          {strip.slice(0, 6).map((tile) => (
            <VideoTile
              key={tile.identity}
              {...tile}
              attachVideo={attachVideo}
              className="aspect-video"
              onTogglePin={() => onTogglePin(tile.identity)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ParticipantStrip({
  tiles,
  attachVideo,
}: {
  tiles: ReturnType<typeof useMeetingEngine>["participants"];
  attachVideo: (identity: string, element: HTMLVideoElement | null, source?: Track.Source) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
      {tiles.map((tile) => (
        <VideoTile
          key={tile.identity}
          {...tile}
          attachVideo={attachVideo}
          className="aspect-video w-full shrink-0"
        />
      ))}
    </div>
  );
}

function ScreenShareStage({
  sharer,
  attachVideo,
}: {
  sharer: ReturnType<typeof useMeetingEngine>["participants"][number];
  attachVideo: (identity: string, element: HTMLVideoElement | null, source?: Track.Source) => void;
}) {
  return (
    <VideoTile
      identity={sharer.identity}
      name={`${sharer.name} — shared screen`}
      isLocal={sharer.isLocal}
      videoEnabled
      audioEnabled={sharer.audioEnabled}
      screenShare
      speaking={false}
      attachVideo={attachVideo}
      className="min-h-0 flex-1"
    />
  );
}

function DocumentStage({ doc, page }: { doc: WorkspaceState["documents"][number]; page: number }) {
  const { mutate } = useWorkspace();
  const [localPage, setLocalPage] = React.useState(page);
  React.useEffect(() => setLocalPage(page), [page]);

  const isImage = doc.mimeType.startsWith("image/");
  const isPdf = doc.mimeType === "application/pdf";
  const isText = doc.mimeType.startsWith("text/");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-white text-slate-900">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <p className="min-w-0 flex-1 truncate text-xs font-semibold">{doc.name}</p>
        {(isPdf || isImage) ? (
          <div className="flex items-center gap-1 text-xs">
            <button
              type="button"
              aria-label="Previous page"
              onClick={() => setLocalPage((value) => Math.max(1, value - 1))}
              className="rounded-md border px-2 py-0.5 hover:bg-muted"
            >
              ‹
            </button>
            <span className="tabular-nums">{localPage}</span>
            <button
              type="button"
              aria-label="Next page"
              onClick={() => setLocalPage((value) => value + 1)}
              className="rounded-md border px-2 py-0.5 hover:bg-muted"
            >
              ›
            </button>
          </div>
        ) : null}
        <button
          type="button"
          onClick={() =>
            void mutate({ type: "facilitate.stage", stage: { kind: "none", documentId: null, page: 1, presenterName: "" } })
          }
          className="rounded-md border px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted"
        >
          Stop presenting
        </button>
      </div>
      <div className="min-h-0 flex-1 bg-slate-100 p-2">
        {isImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={doc.url} alt={doc.name} className="mx-auto h-full max-h-full rounded-lg object-contain shadow" />
        ) : isPdf ? (
          <iframe src={`${doc.url}#page=${localPage}`} title={doc.name} className="h-full w-full rounded-lg bg-white shadow" />
        ) : isText ? (
          <iframe src={doc.url} title={doc.name} className="h-full w-full rounded-lg bg-white shadow" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
            <p>No inline preview for this file type.</p>
            <a href={`${doc.url}?download=1`} download={doc.name} className="font-medium text-brand-700 underline">
              Download to view
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared widgets
// ---------------------------------------------------------------------------

function TimerChip() {
  const { state } = useWorkspace();
  const timer = state.workspace.timer;
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    if (!timer?.running) return;
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [timer?.running]);
  if (!timer) return null;
  const remaining =
    timer.durationMs === null
      ? null
      : timer.running
        ? timer.durationMs - (now - (timer.startedAtMs ?? now))
        : timer.remainingMs;
  const overtime = remaining !== null && remaining < 0;
  const total = Math.max(0, Math.floor((remaining ?? 0) / 1000));
  const pad = (value: number) => String(value).padStart(2, "0");
  const label =
    total >= 3600
      ? `${Math.floor(total / 3600)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
      : `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;

  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
        overtime ? "bg-rose-500/90 text-white" : "bg-white/10 text-white/80",
      )}
    >
      {overtime ? `+${label}` : label}
    </span>
  );
}

function ActivityToasts() {
  const { state } = useWorkspace();
  const [toast, setToast] = React.useState<{ id: string; text: string; actorName: string } | null>(null);
  const seen = React.useRef(new Set<string>());

  React.useEffect(() => {
    const latest = state.timeline[0];
    if (!latest) return;
    if (seen.current.has(latest.id)) return;
    // Skip entries older than 30s (snapshot replays on reconnect).
    if (Date.now() - new Date(latest.createdAt).getTime() > 30_000) {
      seen.current.add(latest.id);
      return;
    }
    seen.current.add(latest.id);
    setToast({ id: latest.id, text: latest.text, actorName: latest.actorName });
    const timer = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(timer);
  }, [state.timeline]);

  if (!toast) return null;
  return (
    <div
      key={toast.id}
      role="status"
      className="pointer-events-none fixed bottom-24 left-4 z-40 max-w-xs rounded-xl bg-slate-900/95 px-3.5 py-2 text-xs text-slate-100 shadow-xl ring-1 ring-white/10"
    >
      <span className="font-semibold">{toast.actorName || "MeetingOS"}</span> {toast.text}
    </div>
  );
}

function ReactionOverlay({ reactions }: { reactions: { id: string; emoji: string; name: string; at: number }[] }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden="true">
      {reactions.map((reaction, index) => (
        <span
          key={reaction.id}
          className="absolute bottom-8 select-none text-3xl drop-shadow-lg animate-[reaction-float_3.5s_ease-out_forwards]"
          style={{ left: `${8 + ((index * 13) % 80)}%` }}
        >
          {reaction.emoji}
        </span>
      ))}
    </div>
  );
}

function identityToParticipantId(identity: string): string {
  return identity.startsWith("p_") ? identity.slice(2) : identity;
}

function useElapsed(live: boolean): number {
  const [elapsed, setElapsed] = React.useState(0);
  React.useEffect(() => {
    if (!live) return;
    const start = Date.now();
    const tick = () => setElapsed(Date.now() - start);
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [live]);
  return elapsed;
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function connectionLabel(participants: { connectionQuality?: ConnectionQuality }[]): string {
  if (participants.length === 0) return "—";
  const worst = participants.reduce((min, p) => Math.min(min, qualityScore(p.connectionQuality)), 4);
  return ["unknown", "poor", "fair", "good", "excellent"][worst] ?? "unknown";
}

function qualityScore(quality?: ConnectionQuality): number {
  switch (quality) {
    case "excellent": return 4;
    case "good": return 3;
    case "poor": return 2;
    case "lost": return 1;
    default: return 0;
  }
}
