"use client";

import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, Maximize2, MessageSquareText, MonitorUp, MonitorX, PhoneOff, PictureInPicture2 } from "lucide-react";
import { CameraButton, MicButton, roundButton } from "@/components/communicate/call-parts";
import { FloatingFrame } from "@/components/live/floating-frame";
import { MeetingNotices } from "@/components/meetings/meeting-notices";
import { mainPicture, MeetingTile, useMeetingPhoto } from "@/components/meetings/meeting-people";
import { Elapsed } from "@/components/meetings/room-parts";
import { ScreenTile } from "@/components/meetings/video-tile";
import { Avatar } from "@/components/ui/avatar";
import type { HostActionFn, HostInfo } from "@/lib/meetings/use-host-controls";
import type { MeetingEngine } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

/**
 * The meeting while the person does something else. In the page it is a
 * window in a corner that can be moved and resized, or a small bar; where
 * the browser allows it, a window of its own above other programs.
 */

export interface MeetingFloatProps {
  title: string;
  engine: MeetingEngine;
  host: HostInfo | null;
  onAction: HostActionFn;
  onMaximise: () => void;
  onChat: () => void;
  onMinimise: () => void;
  onPictureInPicture: (() => void) | null;
}

const quiet = "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand-500/70 max-md:size-10 [&_svg]:size-4";
const canShare = () => typeof navigator !== "undefined" && "getDisplayMedia" in (navigator.mediaDevices ?? {});

function Facts({ engine }: { engine: MeetingEngine }) {
  const people = engine.participants.length;
  return (
    <p className="flex min-w-0 items-center gap-1.5 truncate text-caption text-muted-foreground">
      {engine.recordedBy ? <span className="size-2 shrink-0 animate-live-pulse rounded-full bg-danger-600" role="img" aria-label="This meeting is being recorded" title={`Recorded by ${engine.recordedBy}`} /> : null}
      <span className="truncate">{engine.status === "reconnecting" ? "Reconnecting…" : engine.status === "connected" ? <Elapsed since={engine.join?.startedAtMs ?? null} /> : "Connecting…"}{people > 1 ? `, ${people} people` : ""}</span>
    </p>
  );
}

/** What the small window shows; also the content of the window of its own. */
function MeetingMini({ title, engine, host, onAction, onMaximise, onChat, onMinimise, onPictureInPicture, fill = false }: MeetingFloatProps & { fill?: boolean }) {
  const { self, others, screen, person } = mainPicture(engine.participants, engine.activeSpeakerId);
  const unread = engine.unreadChatCount;
  return (
    <>
      {self?.screenEnabled ? (
        <div role="status" className="flex shrink-0 items-center gap-2 bg-brand-600 py-1.5 pl-3 pr-1.5 text-[13px] font-medium text-white">
          <MonitorUp className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">You&apos;re sharing your screen</span>
          <button type="button" onClick={() => void engine.stopShare()} className="shrink-0 rounded-md bg-white px-2 py-0.5 font-semibold text-[#14161c] outline-none hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white">Stop</button>
        </div>
      ) : null}
      <div className={cn("relative overflow-hidden bg-[#0f1116] text-white", fill ? "min-h-0 flex-1" : "aspect-[16/10] w-full")} onDoubleClick={onMaximise}>
        {screen ? <div className="flex size-full"><ScreenTile participant={screen} onStop={() => undefined} plain /></div> : person ? <MeetingTile participant={person} className="size-full !rounded-none !ring-0" /> : (
          <div className="flex size-full flex-col items-center justify-center gap-1 px-4 text-center text-[13px] text-white/70">
            {self?.videoEnabled ? <MeetingTile participant={self} className="!absolute inset-0 !rounded-none !ring-0" /> : "You're the only one here."}
          </div>
        )}
        {self?.videoEnabled && others.length > 0 ? <MeetingTile participant={self} caption={false} className="!absolute right-2 top-2 h-[22%] min-h-12 w-[26%] min-w-20 !rounded-lg shadow-md" /> : null}
        {screen && person?.videoEnabled ? <MeetingTile participant={person} caption={false} className="!absolute bottom-2 right-2 h-[22%] min-h-12 w-[26%] min-w-20 !rounded-lg shadow-md" /> : null}
      </div>
      <MeetingNotices engine={engine} self={self} host={host} onAction={onAction} look="card" limit={1} className="mx-2 mt-2" />
      <div className="flex shrink-0 items-center gap-2 p-2.5">
        <MicButton engine={engine.controls} self={self} look="card" />
        <CameraButton engine={engine.controls} self={self} look="card" />
        {!self?.screenEnabled && canShare() && engine.canShareScreen && !fill ? <button type="button" className={cn(roundButton("card"), "max-md:hidden")} disabled={engine.status !== "connected" || engine.busy.screen} onClick={() => void engine.startShare()} aria-label="Share your screen" title="Share your screen"><MonitorUp aria-hidden="true" /></button> : null}
        {self?.screenEnabled && fill ? <button type="button" className={roundButton("card", "on")} onClick={() => void engine.stopShare()} aria-label="Stop sharing your screen" title="Stop sharing your screen"><MonitorX aria-hidden="true" /></button> : null}
        <span className="min-w-0 flex-1">{fill ? <><p className="truncate text-[13px] font-semibold leading-4">{title}</p><Facts engine={engine} /></> : null}</span>
        {fill ? null : (
          <button type="button" className={cn(quiet, "relative")} onClick={onChat} aria-label={unread ? `Open the meeting's chat, ${unread} new` : "Open the meeting's chat"} title="Meeting chat">
            <MessageSquareText aria-hidden="true" />
            {unread ? <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-brand-600 px-1 text-center text-2xs font-semibold leading-4 text-white">{unread > 9 ? "9+" : unread}</span> : null}
          </button>
        )}
        {fill ? <button type="button" className={quiet} onClick={onMaximise} aria-label="Back to MeetingOS" title="Back to MeetingOS"><Maximize2 aria-hidden="true" /></button> : null}
        {!fill && onPictureInPicture ? <button type="button" className={cn(quiet, "max-md:hidden")} onClick={onPictureInPicture} aria-label="Keep above other programs" title="Keep above other programs"><PictureInPicture2 aria-hidden="true" /></button> : null}
        {fill ? null : <button type="button" className={quiet} onClick={onMinimise} aria-label="Collapse to a small bar" title="Collapse to a small bar"><ChevronDown aria-hidden="true" /></button>}
        <button type="button" className={roundButton("card", "leave")} onClick={() => void engine.leave()} aria-label="Leave the meeting" title="Leave the meeting"><PhoneOff aria-hidden="true" /></button>
      </div>
    </>
  );
}

export function FloatingMeeting({ pill, onExpand, ...props }: MeetingFloatProps & { pill: boolean; onExpand: () => void }) {
  const { title, engine, onMaximise } = props;
  const { self, others, person } = mainPicture(engine.participants, engine.activeSpeakerId);
  const photo = useMeetingPhoto(person?.id);
  const speaking = others.some((entry) => entry.speaking);
  const waiting = props.host?.waiting.length ?? 0;
  return (
    <FloatingFrame label={`Meeting, ${title}`} storage="meetingos.meeting" pill={pill} resize={{ min: 288, max: 640, initial: 340 }}>
      {(grip) => pill ? (
        <>
          <button type="button" onClick={onExpand} aria-label={`Show the meeting ${title}`} title="Show the meeting" className="flex min-w-0 items-center gap-2.5 rounded-full pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-500/70">
            <span className={cn("relative rounded-full ring-2 ring-transparent transition-shadow duration-(--motion-fast)", speaking && "ring-brand-500")}>
              <Avatar name={person?.name ?? title} src={photo} size="lg" aria-hidden="true" />
              {waiting + engine.unreadChatCount > 0 ? <span className="absolute -right-0.5 -top-0.5 size-3 rounded-full border-2 border-elevated bg-brand-600" role="img" aria-label={waiting ? "Somebody is waiting to join" : "New messages in the meeting"} /> : null}
            </span>
            <span className="min-w-0 max-w-36"><span className="block truncate text-[13px] font-semibold leading-4">{title}</span><Facts engine={engine} /></span>
          </button>
          <MicButton engine={engine.controls} self={self} look="card" />
          {self?.screenEnabled ? <button type="button" className={roundButton("card", "on")} onClick={() => void engine.stopShare()} aria-label="Stop sharing your screen" title="Stop sharing your screen"><MonitorX aria-hidden="true" /></button> : null}
          <button type="button" className={roundButton("card", "leave")} onClick={() => void engine.leave()} aria-label="Leave the meeting" title="Leave the meeting"><PhoneOff aria-hidden="true" /></button>
          <button type="button" className={quiet} onClick={onExpand} aria-label="Show the meeting larger" title="Show the meeting larger"><ChevronUp aria-hidden="true" /></button>
        </>
      ) : (
        <>
          <header className="flex h-11 cursor-grab items-center gap-1 pl-1.5 pr-1.5 active:cursor-grabbing">
            {grip}
            <span className="min-w-0 flex-1 leading-4">
              <button type="button" onClick={onMaximise} className="block max-w-full truncate rounded-sm text-left text-[13px] font-semibold leading-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-brand-500/70">{title}</button>
              <Facts engine={engine} />
            </span>
            <button type="button" className={quiet} onClick={onMaximise} aria-label="Back to the full meeting" title="Back to the full meeting"><Maximize2 aria-hidden="true" /></button>
          </header>
          <MeetingMini {...props} />
        </>
      )}
    </FloatingFrame>
  );
}

export function PipMeeting({ target, ...props }: MeetingFloatProps & { target: Window }) {
  return createPortal(<section aria-label={`Meeting, ${props.title}`} className="flex h-screen flex-col bg-elevated text-foreground"><MeetingMini {...props} fill /></section>, target.document.body);
}
