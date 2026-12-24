"use client";

/**
 * The controls at the bottom of the room, in three zones on wide screens:
 * where the meeting stands, what you do yourself, and what you open. On a
 * phone the less used ones move into "More". Microphone and camera are the
 * same buttons as in calls: they show the real state of the device.
 */

import * as React from "react";
import {
  Captions as CaptionsIcon,
  ChevronUp,
  Circle,
  CircleStop,
  Expand,
  EyeOff,
  Film,
  Hand,
  ImageOff,
  Images,
  Info,
  Keyboard,
  LayoutGrid,
  LayoutPanelLeft,
  MessageSquare,
  Minimize2,
  MonitorUp,
  MonitorX,
  MoreHorizontal,
  PanelRight,
  PhoneOff,
  PictureInPicture2,
  Presentation,
  Settings2,
  Sparkles,
  Smile,
  SwitchCamera,
  Users,
  type LucideIcon,
} from "lucide-react";
import { CameraButton, DeviceArrow, MicButton, roundButton, stageMenu } from "@/components/communicate/call-parts";
import { useCoarsePointer } from "@/components/communicate/shared";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { REACTIONS } from "@/lib/meetings/signals";
import type { MeetingEngine } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

export type VideoLayout = "gallery" | "speaker";
export type RoomMode = "conversation" | "collaboration" | "presentation";
export type RoomPanel = "chat" | "people" | "workspace";

export const ROOM_VIEWS: { mode: RoomMode; layout?: VideoLayout; label: string; hint: string; icon: LucideIcon }[] = [
  { mode: "conversation", layout: "gallery", label: "Gallery", hint: "Everyone the same size", icon: LayoutGrid },
  { mode: "conversation", layout: "speaker", label: "Speaker", hint: "Whoever talks is large", icon: LayoutPanelLeft },
  { mode: "collaboration", label: "Collaborate", hint: "Video beside the workspace", icon: PanelRight },
  { mode: "presentation", label: "Focus", hint: "What is being presented", icon: Presentation },
];
export const viewOf = (mode: RoomMode, layout: VideoLayout) => ROOM_VIEWS.find((view) => view.mode === mode && (!view.layout || view.layout === layout))!;

export interface MeetingToolbarProps {
  engine: MeetingEngine;
  isHost: boolean;
  hasAuthority: boolean;
  /** People to let in, and raised hands. */
  attention: number;
  mode: RoomMode;
  layout: VideoLayout;
  onView: (mode: RoomMode, layout?: VideoLayout) => void;
  panel: RoomPanel | null;
  onTogglePanel: (panel: RoomPanel) => void;
  hideSelf: boolean;
  onHideSelf: (hide: boolean) => void;
  blur: { on: boolean } | null;
  onBlur: (on: boolean) => void;
  showCaptions: boolean;
  onShowCaptions: (show: boolean) => void;
  onTranscript: () => void;
  onRecord: () => void;
  onEnd: () => void;
  onOpenDevices: () => void;
  onOpenDetails: () => void;
  onOpenKeys: () => void;
  onMinimise: (() => void) | null;
  onPictureInPicture: (() => void) | null;
  onFullScreen: () => void;
  /** Shown at the left on wide screens. */
  status?: React.ReactNode;
}

/** A control with its name under it. The name disappears when the screen is low, such as a phone held sideways. */
function Named({ text, className, children }: { text: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("flex min-w-12 flex-col items-center gap-1", className)}>
      {children}
      <span aria-hidden="true" className="max-w-20 truncate whitespace-nowrap text-2xs text-white/70 [@media(max-height:480px)]:hidden">{text}</span>
    </div>
  );
}

function Round({ label, hint, icon: Icon, on, tone, badge, onClick, disabled, pressed }: { label: string; hint?: string; icon: LucideIcon; on?: boolean; tone?: "on"; badge?: number; onClick: () => void; disabled?: boolean; pressed?: boolean }) {
  return (
    <Tooltip content={hint ? `${label} (${hint})` : label}>
      <button type="button" className={cn(roundButton("stage", tone ?? "plain"), on && "bg-white text-[#14161c] hover:bg-white/90")} aria-label={badge ? `${label} (${badge} new)` : label} aria-pressed={pressed ?? on} onClick={onClick} disabled={disabled}>
        <Icon aria-hidden="true" />
        {badge ? <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-brand-600 px-1 text-center text-2xs font-semibold leading-[18px] text-white ring-2 ring-[#0c0e12]">{badge > 9 ? "9+" : badge}</span> : null}
      </button>
    </Tooltip>
  );
}

function Menu({ label, icon: Icon, align = "center", children }: { label: string; icon: LucideIcon; align?: "center" | "end"; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip content={label} hidden={open}>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={label} className={cn(roundButton("stage"), "data-[state=open]:bg-white/25")}><Icon aria-hidden="true" /></button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent side="top" align={align} sideOffset={12} className={cn(stageMenu, "w-72")}>{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

export function MeetingToolbar(props: MeetingToolbarProps) {
  const { engine, isHost, mode, layout, panel, onTogglePanel } = props;
  const me = engine.participants.find((person) => person.isLocal);
  const connected = engine.status === "connected";
  const recording = engine.recording === "on";
  const canRecord = isHost && (engine.recording === "off" || recording);
  const sharing = me?.screenEnabled ?? false;
  const canCapture = "getDisplayMedia" in (navigator.mediaDevices ?? {});
  const coarse = useCoarsePointer();
  const view = viewOf(mode, layout);
  const hand = Boolean(me?.handRaisedAt);

  const reactions = (
    <div className="flex justify-between gap-0.5 p-1">
      {REACTIONS.map((emoji) => (
        <DropdownMenuItem key={emoji} onSelect={(event) => { event.preventDefault(); engine.sendReaction(emoji); }} aria-label={`React with ${emoji}`} className="justify-center px-2 py-1.5 text-xl transition-transform active:scale-90">
          {emoji}
        </DropdownMenuItem>
      ))}
    </div>
  );
  const views = (
    <>
      {ROOM_VIEWS.map((item) => (
        <DropdownMenuItem key={item.label} role="menuitemradio" aria-checked={item === view} onSelect={() => props.onView(item.mode, item.layout)} className={cn(item === view && "bg-white/10")}>
          <item.icon aria-hidden="true" />
          <span className="min-w-0"><span className="block font-medium">{item.label}</span><span className="block text-xs text-muted-foreground">{item.hint}</span></span>
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem role="menuitemcheckbox" aria-checked={props.hideSelf} onSelect={() => props.onHideSelf(!props.hideSelf)}><EyeOff aria-hidden="true" />{props.hideSelf ? "Show my own picture" : "Hide my own picture"}</DropdownMenuItem>
      {props.blur ? <DropdownMenuItem role="menuitemcheckbox" aria-checked={props.blur.on} onSelect={() => props.onBlur(!props.blur!.on)}><Sparkles aria-hidden="true" />{props.blur.on ? "Stop blurring my background" : "Blur my background"}</DropdownMenuItem> : null}
      <DropdownMenuItem role="menuitemcheckbox" aria-checked={engine.controls.saving} onSelect={() => engine.controls.saveData(!engine.controls.saving)}>{engine.controls.saving ? <Images aria-hidden="true" /> : <ImageOff aria-hidden="true" />}{engine.controls.saving ? "Show others' video again" : "Hide others' video to save data"}</DropdownMenuItem>
    </>
  );
  const leave = (
    <>
      <DropdownMenuItem onSelect={() => void engine.leave()}><PhoneOff aria-hidden="true" />Leave, the others go on</DropdownMenuItem>
      <DropdownMenuItem variant="destructive" onSelect={props.onEnd}><CircleStop aria-hidden="true" />End for everyone</DropdownMenuItem>
    </>
  );

  return (
    <div role="toolbar" aria-label="Meeting controls" className="flex w-full items-start justify-center gap-x-2 sm:gap-x-3 xl:grid xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <div className="hidden min-w-0 self-center xl:block">{props.status}</div>

      <div className="flex items-start gap-x-2 sm:gap-x-3">
        <Named text={me?.audioEnabled ? "Mute" : "Unmute"}>
          <span className="flex rounded-full sm:bg-white/8"><MicButton engine={engine.controls} self={me} look="stage" hint="M" /><span className="hidden sm:flex"><DeviceArrow label="Microphone and speaker" kinds={["audioinput", "audiooutput"]} engine={engine.controls} /></span></span>
        </Named>
        <Named text="Camera">
          <span className="flex rounded-full sm:bg-white/8"><CameraButton engine={engine.controls} self={me} look="stage" hint="V" className={cn(engine.busy.camera && "animate-pulse")} /><span className="hidden sm:flex"><DeviceArrow label="Choose a camera" kinds={["videoinput"]} engine={engine.controls} /></span></span>
        </Named>
        {engine.canShareScreen && canCapture ? (
          <Named text={sharing ? "Stop sharing" : "Share"} className="max-sm:hidden">
            <span className={cn("flex rounded-full", !sharing && "bg-white/8")}>
              <Round label={sharing ? "Stop sharing" : "Share screen"} hint="S" icon={sharing ? MonitorX : MonitorUp} tone={sharing ? "on" : undefined} pressed={sharing} onClick={() => void engine.toggleScreenShare()} disabled={!connected || engine.busy.screen} />
              {sharing ? null : (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><button type="button" aria-label="Ways to share" disabled={!connected} className="flex h-12 w-7 shrink-0 items-center justify-center rounded-r-full pr-1 text-white/80 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/90 disabled:opacity-40"><ChevronUp className="size-4" aria-hidden="true" /></button></DropdownMenuTrigger>
                  <DropdownMenuContent align="center" side="top" sideOffset={12} className={cn(stageMenu, "w-72")}>
                    <DropdownMenuItem onSelect={() => void engine.startShare("detail")}><MonitorUp aria-hidden="true" /><span><span className="block font-medium">Documents and slides</span><span className="block text-xs text-muted-foreground">Keeps text sharp</span></span></DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void engine.startShare("motion")}><Film aria-hidden="true" /><span><span className="block font-medium">Video or animation</span><span className="block text-xs text-muted-foreground">Keeps movement smooth</span></span></DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </span>
          </Named>
        ) : null}
        <Named text={hand ? "Lower" : "Hand"} className="max-sm:hidden"><Round label={hand ? "Lower hand" : "Raise hand"} hint="H" icon={Hand} on={hand} onClick={engine.toggleHand} disabled={!connected} /></Named>
        <Named text="React" className="max-sm:hidden"><Menu label="Reactions" icon={Smile}>{reactions}</Menu></Named>
      </div>

      <div className="flex items-start justify-end gap-x-2 sm:gap-x-3">
        <Named text="Chat"><Round label="Chat" hint="C" icon={MessageSquare} on={panel === "chat"} badge={engine.unreadChatCount} onClick={() => onTogglePanel("chat")} /></Named>
        <Named text="People" className={cn(!props.attention && "max-sm:hidden")}><Round label="People" hint="P" icon={Users} on={panel === "people"} badge={props.attention} onClick={() => onTogglePanel("people")} /></Named>
        <Named text="Workspace" className="max-md:hidden"><Round label="Workspace" icon={PanelRight} on={panel === "workspace"} onClick={() => onTogglePanel("workspace")} /></Named>
        <Named text="View" className="max-md:hidden"><Menu label="Change the view" icon={view.icon}>{views}</Menu></Named>
        <Named text="More">
          <Menu label="More" icon={MoreHorizontal} align="end">
            <div className="sm:hidden">
              {reactions}
              <DropdownMenuItem onSelect={engine.toggleHand}><Hand aria-hidden="true" />{hand ? "Lower hand" : "Raise hand"}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onTogglePanel("people")}><Users aria-hidden="true" />People</DropdownMenuItem>
              {engine.canShareScreen && canCapture ? <DropdownMenuItem onSelect={() => void engine.toggleScreenShare()}>{sharing ? <MonitorX aria-hidden="true" /> : <MonitorUp aria-hidden="true" />}{sharing ? "Stop sharing" : "Share screen"}</DropdownMenuItem> : null}
            </div>
            <div className="md:hidden">
              <DropdownMenuItem onSelect={() => onTogglePanel("workspace")}><PanelRight aria-hidden="true" />Workspace</DropdownMenuItem>
              {props.onMinimise ? <DropdownMenuItem onSelect={props.onMinimise}><Minimize2 aria-hidden="true" />Keep working, meeting in a small window</DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              <DropdownMenuLabel>View</DropdownMenuLabel>
              {views}
              <DropdownMenuSeparator />
            </div>
            {coarse && me?.videoEnabled ? <DropdownMenuItem onSelect={() => void engine.flipCamera()}><SwitchCamera aria-hidden="true" />Other camera</DropdownMenuItem> : null}
            {isHost ? <DropdownMenuItem onSelect={props.onRecord} disabled={!canRecord || !connected}>{recording ? <CircleStop aria-hidden="true" /> : <Circle aria-hidden="true" />}{recording ? "Stop recording" : "Record the meeting"}</DropdownMenuItem> : null}
            {isHost ? <DropdownMenuItem onSelect={props.onTranscript} disabled={!connected}><CaptionsIcon aria-hidden="true" />{engine.transcribedBy ? "Stop the transcript" : "Start a transcript"}</DropdownMenuItem> : null}
            {engine.transcribedBy ? <DropdownMenuItem role="menuitemcheckbox" aria-checked={props.showCaptions} onSelect={() => props.onShowCaptions(!props.showCaptions)}><CaptionsIcon aria-hidden="true" />{props.showCaptions ? "Hide captions" : "Show captions"}</DropdownMenuItem> : null}
            {isHost || engine.transcribedBy ? <DropdownMenuSeparator /> : null}
            {props.onPictureInPicture ? <DropdownMenuItem onSelect={props.onPictureInPicture} className="max-md:hidden"><PictureInPicture2 aria-hidden="true" />Keep above other programs</DropdownMenuItem> : null}
            {document.fullscreenEnabled ? <DropdownMenuItem onSelect={props.onFullScreen}><Expand aria-hidden="true" />Whole display on or off</DropdownMenuItem> : null}
            <DropdownMenuItem onSelect={props.onOpenDevices}><Settings2 aria-hidden="true" />Camera and sound</DropdownMenuItem>
            <DropdownMenuItem onSelect={props.onOpenDetails}><Info aria-hidden="true" />Meeting details</DropdownMenuItem>
            <DropdownMenuItem onSelect={props.onOpenKeys} className="max-md:hidden"><Keyboard aria-hidden="true" />Keyboard shortcuts</DropdownMenuItem>
          </Menu>
        </Named>
        <Named text="Leave">
          {props.hasAuthority ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><button type="button" className={roundButton("stage", "leave")} aria-label="Leave or end"><PhoneOff aria-hidden="true" /></button></DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" sideOffset={12} className={stageMenu}>{leave}</DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <button type="button" className={roundButton("stage", "leave")} aria-label="Leave" onClick={() => void engine.leave()}><PhoneOff aria-hidden="true" /></button>
          )}
        </Named>
      </div>
    </div>
  );
}
