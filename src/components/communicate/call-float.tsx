"use client";

import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, Maximize2, MonitorUp, MonitorX, PhoneOff, PictureInPicture2 } from "lucide-react";
import { CallClock, CallNotice, CameraButton, MicButton, roundButton, usePhoto } from "@/components/communicate/call-parts";
import { CallTile, type SurfaceProps } from "@/components/communicate/call-stage";
import { ChatLink } from "@/components/communicate/nav";
import { FloatingFrame } from "@/components/live/floating-frame";
import { ScreenTile } from "@/components/meetings/video-tile";
import { Avatar } from "@/components/ui/avatar";
import type { EngineParticipant } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

/**
 * The call while the person does something else: a window in a corner that
 * can be moved, a pill when even that is too much, and a window of its own
 * above other programs where the browser can do it.
 */

export interface FloatProps extends SurfaceProps {
  onMaximise: () => void;
}

/** What is worth showing small: a shared screen, else whoever speaks, else the first with a camera. */
export function mainOf(engine: FloatProps["engine"], people: FloatProps["people"]): { screen: EngineParticipant | null; person: EngineParticipant | null; self: EngineParticipant | undefined; others: EngineParticipant[] } {
  const live = people.flatMap((person) => (person.live ? [person.live] : []));
  const others = live.filter((person) => !person.isLocal);
  const speaking = others.find((person) => person.identity === engine.speaker);
  return {
    screen: others.find((person) => person.screenEnabled) ?? null,
    person: (speaking?.videoEnabled ? speaking : null) ?? others.find((person) => person.videoEnabled) ?? speaking ?? others[0] ?? null,
    self: live.find((person) => person.isLocal),
    others,
  };
}

const textButton = "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand-500/70 max-md:size-10 [&_svg]:size-4";

function Status({ call, status, others }: { call: FloatProps["call"]; status: string | null; others: number }) {
  return <p role={status ? "status" : undefined} className="truncate text-caption text-muted-foreground">{status ?? (call.answeredAt ? <CallClock since={call.answeredAt} /> : "In call")}{others > 1 ? `, ${others + 1} people` : ""}</p>;
}

/** Everything the small window shows; also the content of the window of its own. */
export function CallMini({ call, engine, people, status, onHangUp, onMinimise, onMaximise, onPictureInPicture, waiting, fill = false }: FloatProps & { fill?: boolean }) {
  const { screen, person, self, others } = mainOf(engine, people);
  const missing = people.find((entry) => !entry.live && !entry.me && entry.status === "joined");
  const alone = call.kind === "direct" ? call.participants.find((seat) => seat.userId !== call.startedById)?.userId : null;
  const photo = usePhoto(missing?.userId ?? alone);
  return (
    <>
      <div className={cn("relative overflow-hidden bg-[#0f1116] text-white", fill ? "min-h-0 flex-1" : "aspect-[16/10] w-full")}>
        {screen ? <div className="flex size-full"><ScreenTile participant={screen} onStop={() => undefined} /></div> : person ? <CallTile person={person} className="size-full !rounded-none !ring-0" /> : (
          <div className="dark flex size-full flex-col items-center justify-center gap-2">
            <Avatar name={missing?.name ?? call.title} src={photo ?? undefined} className="size-16 text-xl" aria-hidden="true" />
            <p className="px-4 text-center text-caption text-white/70">{missing ? `Waiting for ${missing.name.split(" ")[0]} to come back…` : waiting ? "Calling…" : (status ?? "You're the only one here.")}</p>
          </div>
        )}
        {self?.videoEnabled ? <CallTile person={self} caption={false} className="!absolute right-2 top-2 h-12 w-20 !rounded-lg shadow-md" /> : null}
        {screen && person?.videoEnabled ? <CallTile person={person} caption={false} className="!absolute bottom-2 right-2 h-12 w-20 !rounded-lg shadow-md" /> : null}
      </div>
      <CallNotice engine={engine} self={self} look="card" className="mx-2 mt-2" />
      <div className="flex shrink-0 items-center gap-2 p-2.5">
        <MicButton engine={engine} self={self} look="card" />
        <CameraButton engine={engine} self={self} look="card" />
        {self?.screenEnabled ? <button type="button" className={roundButton("card", "on")} onClick={() => void engine.toggle("screen")} aria-label="Stop sharing your screen" title="Stop sharing your screen"><MonitorX aria-hidden="true" /></button> : "getDisplayMedia" in (navigator.mediaDevices ?? {}) && !fill ? <button type="button" className={cn(roundButton("card"), "max-md:hidden")} disabled={engine.phase !== "connected"} onClick={() => void engine.toggle("screen")} aria-label="Share your screen" title="Share your screen"><MonitorUp aria-hidden="true" /></button> : null}
        <span className="min-w-0 flex-1">{fill ? <><p className="truncate text-[13px] font-semibold leading-4">{call.title}</p><Status call={call} status={status} others={others.length} /></> : null}</span>
        {fill ? <button type="button" className={textButton} onClick={onMaximise} aria-label="Back to MeetingOS" title="Back to MeetingOS"><Maximize2 aria-hidden="true" /></button> : null}
        {!fill && onPictureInPicture ? <button type="button" className={cn(textButton, "max-md:hidden")} onClick={onPictureInPicture} aria-label="Open in its own window" title="Open in its own window"><PictureInPicture2 aria-hidden="true" /></button> : null}
        {!fill ? <button type="button" className={textButton} onClick={onMinimise} aria-label="Collapse" title="Collapse"><ChevronDown aria-hidden="true" /></button> : null}
        <button type="button" className={roundButton("card", "leave")} onClick={() => onHangUp()} aria-label="Leave call" title="Leave call"><PhoneOff aria-hidden="true" /></button>
      </div>
    </>
  );
}

/* ─── In the page ─────────────────────────────────────────────────────────── */

export function FloatingCall({ pill, onExpand, ...props }: FloatProps & { pill: boolean; onExpand: () => void }) {
  const { call, engine, people, status, onHangUp, onMaximise } = props;
  const { self, others, person } = mainOf(engine, people);
  const speaking = others.some((entry) => entry.speaking);
  return (
    <FloatingFrame label={`Call, ${call.title}`} storage="meetingos.call" pill={pill}>
      {(grip) => pill ? (
        <>
          <button type="button" onClick={onExpand} aria-label={`Show the call with ${call.title}`} title="Show the call" className="flex min-w-0 items-center gap-2.5 rounded-full pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-500/70">
            <span className={cn("rounded-full ring-2 ring-transparent transition-shadow duration-(--motion-fast)", speaking && "ring-brand-500")}><PillFace name={person?.name ?? call.title} userId={person?.id ?? null} /></span>
            <span className="min-w-0 max-w-36"><span className="block truncate text-[13px] font-semibold leading-4">{call.title}</span><Status call={call} status={status} others={others.length} /></span>
          </button>
          <MicButton engine={engine} self={self} look="card" />
          <button type="button" className={roundButton("card", "leave")} onClick={() => onHangUp()} aria-label="Leave call" title="Leave call"><PhoneOff aria-hidden="true" /></button>
          <button type="button" className={textButton} onClick={onExpand} aria-label="Show the call larger" title="Show the call larger"><ChevronUp aria-hidden="true" /></button>
        </>
      ) : (
        <>
          <header className="flex h-11 cursor-grab items-center gap-1 pl-1.5 pr-1.5 active:cursor-grabbing">
            {grip}
            <span className="min-w-0 flex-1 leading-4">
              <ChatLink href={`/communicate/${call.conversationId}`} className="block w-fit max-w-full truncate rounded-sm text-[13px] font-semibold leading-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-brand-500/70">{call.title}</ChatLink>
              <Status call={call} status={status} others={others.length} />
            </span>
            <button type="button" className={textButton} onClick={onMaximise} aria-label="Make larger" title="Make larger"><Maximize2 aria-hidden="true" /></button>
          </header>
          <CallMini {...props} />
        </>
      )}
    </FloatingFrame>
  );
}

const PillFace = ({ name, userId }: { name: string; userId: string | null }) => <Avatar name={name} src={usePhoto(userId) ?? undefined} size="lg" aria-hidden="true" />;

/* ─── In a window of its own ──────────────────────────────────────────────── */

export function PipCall({ target, ...props }: FloatProps & { target: Window }) {
  return createPortal(<section aria-label={`Call, ${props.call.title}`} className="flex h-screen flex-col bg-elevated text-foreground"><CallMini {...props} fill /></section>, target.document.body);
}
