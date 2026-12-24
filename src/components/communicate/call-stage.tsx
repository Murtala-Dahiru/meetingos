"use client";

import * as React from "react";
import {
  ChevronUp, Expand, Grid2x2, ImageOff, Images, LayoutPanelLeft, MessageSquareText, Minimize2, MonitorUp, MonitorX, MoreHorizontal, PhoneOff, PictureInPicture2, SwitchCamera, UsersRound, type LucideIcon,
} from "lucide-react";
import { CallPeople } from "@/components/communicate/call-people";
import { CallClock, CallNotice, CameraButton, DeviceArrow, DeviceItems, MicButton, roundButton, stageMenu, useDevices, usePhoto, type CallPerson } from "@/components/communicate/call-parts";
import { go } from "@/components/communicate/nav";
import { useCoarsePointer } from "@/components/communicate/shared";
import { useMediaQuery } from "@/components/inbox/shared";
import { ScreenTile, VideoTile } from "@/components/meetings/video-tile";
import { Avatar } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { fitTiles, tileLimit } from "@/lib/communicate/call-layout";
import type { CallView } from "@/lib/communicate/model";
import type { CallEngine } from "@/lib/communicate/use-call-engine";
import type { EngineParticipant } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

export interface SurfaceProps {
  call: CallView;
  engine: CallEngine;
  people: CallPerson[];
  /** Words for where the call stands, or null while it simply runs. */
  status: string | null;
  waiting: boolean;
  onHangUp: (everybody?: boolean) => void;
  onMinimise: () => void;
  onPictureInPicture: (() => void) | null;
}

function useSize<T extends HTMLElement>(): [React.RefObject<T | null>, { width: number; height: number }] {
  const ref = React.useRef<T>(null);
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const read = () => setSize((before) => (before.width === element.clientWidth && before.height === element.clientHeight ? before : { width: element.clientWidth, height: element.clientHeight }));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

export function CallTile({ person, ...props }: { person: EngineParticipant } & Omit<React.ComponentProps<typeof VideoTile>, "participant" | "photo">) {
  return <VideoTile participant={person} photo={usePhoto(person.id)} {...props} />;
}

/** The call on the whole screen. */
export function CallStage({ call, engine, people, status, waiting, onHangUp, onMinimise, onPictureInPicture, ref }: SurfaceProps & { ref?: React.Ref<HTMLElement> }) {
  const [layout, setLayout] = React.useState<"grid" | "speaker">("grid");
  const [pinned, setPinned] = React.useState<string | null>(null);
  const [panel, setPanel] = React.useState(false);
  const coarse = useCoarsePointer();
  const wide = useMediaQuery("(min-width: 1024px)");
  const [area, size] = useSize<HTMLDivElement>();
  const section = React.useRef<HTMLElement | null>(null);
  const live = people.flatMap((person) => (person.live ? [person.live] : []));
  const self = live.find((person) => person.isLocal);
  const others = live.filter((person) => !person.isLocal);
  const shared = others.find((person) => person.screenEnabled);
  const big = !shared ? (live.find((person) => person.identity === pinned) ?? (layout === "speaker" && others.length > 1 ? (others.find((person) => person.identity === engine.speaker) ?? others[0]) : undefined)) : undefined;
  const gone = people.filter((person) => !person.live && !person.me && person.status === "joined");
  const ringing = people.filter((person) => person.status === "ringing" && !person.me).map((person) => person.name);
  const pin = (person: EngineParticipant) => (others.length > 1 ? () => setPinned(pinned === person.identity ? null : person.identity) : undefined);
  const inside = others.length + (self ? 1 : 0);

  React.useEffect(() => section.current?.focus({ preventScroll: true }), []);

  /** Single keys, as long as nobody is typing. */
  // Between two people, leaving ends it anyway.
  const canEnd = call.host && call.kind !== "direct" && inside > 1;
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat || (event.target as HTMLElement).closest("input,textarea,[role=menu]")) return;
    const run = { m: () => void engine.toggle("mic"), v: () => void engine.toggle("camera"), p: () => setPanel((open) => !open), escape: panel ? () => setPanel(false) : onMinimise }[event.key.toLowerCase()];
    if (!run) return;
    event.preventDefault();
    run();
  }

  const canShare = "getDisplayMedia" in (navigator.mediaDevices ?? {});
  const chat = () => {
    onMinimise();
    go(`/communicate/${call.conversationId}`);
  };

  return (
    <section
      ref={(element) => {
        section.current = element;
        if (typeof ref === "function") ref(element);
        else if (ref) ref.current = element;
      }}
      tabIndex={-1}
      aria-label={`Call, ${call.title}`}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-50 flex flex-col bg-[#0f1116] text-white outline-none"
    >
      <header className="flex h-14 shrink-0 items-center gap-1 px-3 md:px-4">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-body font-semibold leading-5">{call.title}</h1>
          <p role={status ? "status" : undefined} className="truncate text-caption text-white/70">
            {status ?? (call.answeredAt ? <CallClock since={call.answeredAt} /> : "In call")}{inside > 2 ? `, ${inside} people` : ""}{engine.saving ? ", others' video hidden" : ""}
          </p>
        </div>
        {others.length > 1 && !shared ? <HeaderButton icon={layout === "grid" ? LayoutPanelLeft : Grid2x2} label={layout === "grid" ? "Show the speaker large" : "Show everybody the same size"} onClick={() => { setLayout(layout === "grid" ? "speaker" : "grid"); setPinned(null); }} /> : null}
        {onPictureInPicture ? <HeaderButton icon={PictureInPicture2} label="Open in its own window" className="max-md:hidden" onClick={onPictureInPicture} /> : null}
        <HeaderButton icon={Minimize2} label="Make smaller" hint="Esc" onClick={onMinimise} />
      </header>

      <div className="flex min-h-0 flex-1">
        <div ref={area} className="relative mx-2 min-h-0 min-w-0 flex-1 md:mx-3">
          {self?.screenEnabled ? (
            <div role="status" className="absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-full bg-brand-600 py-1.5 pl-4 pr-1.5 text-[13px] font-medium shadow-lg animate-slide-up">
              Everyone sees your screen
              <button type="button" onClick={() => void engine.toggle("screen")} className="rounded-full bg-white px-3 py-1 font-semibold text-[#14161c] outline-none hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-600">Stop sharing</button>
            </div>
          ) : null}
          {shared ? (
            <Focus strip={live} beside={wide} pin={() => undefined} pinned={null}><div className="flex size-full"><ScreenTile participant={shared} onStop={() => undefined} /></div></Focus>
          ) : big ? (
            <Focus strip={live.filter((person) => person !== big)} beside={wide} pin={pin} pinned={pinned}><CallTile person={big} pinned={pinned === big.identity} onTogglePin={pin(big)} className="size-full" /></Focus>
          ) : others.length === 0 ? (
            <Alone call={call} waiting={waiting} gone={gone} ringing={ringing} connected={engine.phase === "connected"} />
          ) : others.length === 1 ? (
            <CallTile person={others[0]!} className="size-full" />
          ) : (
            <Grid people={live} size={size} onPin={pin} pinned={pinned} onMore={() => setPanel(true)} />
          )}
          {/* With one other person, or nobody yet, the own picture is a small one in the corner. */}
          {self && others.length <= 1 && !shared && !big ? <CallTile person={self} className={cn("!absolute bottom-3 right-3 z-10 shadow-xl transition-[width,height] duration-(--motion-panel)", self.videoEnabled ? "h-36 w-24 sm:h-[126px] sm:w-56" : "h-20 w-24 sm:h-24 sm:w-40")} /> : null}
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3"><CallNotice engine={engine} self={self} look="stage" className="pointer-events-auto max-w-md" /></div>
        </div>
        {panel && wide ? <CallPeople call={call} people={people} onClose={() => setPanel(false)} className="mr-3 w-80 shrink-0 overflow-hidden rounded-2xl" /> : null}
      </div>
      {panel && !wide ? (
        <div className="absolute inset-0 z-30 flex flex-col justify-end bg-black/50 animate-fade-in" onClick={(event) => event.target === event.currentTarget && setPanel(false)}>
          <CallPeople call={call} people={people} onClose={() => setPanel(false)} className="max-h-[75%] rounded-t-2xl animate-slide-up" />
        </div>
      ) : null}

      <footer className="flex shrink-0 flex-wrap items-start justify-center gap-x-2.5 gap-y-2 px-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 sm:gap-x-4">
        <Labelled text={self?.audioEnabled ? "Mute" : "Unmute"}>
          <span className="flex rounded-full sm:bg-white/8"><MicButton engine={engine} self={self} look="stage" hint="M" /><span className="hidden sm:flex"><DeviceArrow label="Microphone and speaker" kinds={["audioinput", "audiooutput"]} engine={engine} /></span></span>
        </Labelled>
        <Labelled text="Camera">
          <span className="flex rounded-full sm:bg-white/8"><CameraButton engine={engine} self={self} look="stage" hint="V" /><span className="hidden sm:flex"><DeviceArrow label="Choose a camera" kinds={["videoinput"]} engine={engine} /></span></span>
        </Labelled>
        {canShare ? (
          <Labelled text={self?.screenEnabled ? "Stop sharing" : "Share"} className="max-sm:hidden">
            <button type="button" className={roundButton("stage", self?.screenEnabled ? "on" : "plain")} disabled={engine.phase !== "connected"} onClick={() => void engine.toggle("screen")} aria-label={self?.screenEnabled ? "Stop sharing your screen" : "Share your screen"}>{self?.screenEnabled ? <MonitorX aria-hidden="true" /> : <MonitorUp aria-hidden="true" />}</button>
          </Labelled>
        ) : null}
        <Labelled text="People" className="max-sm:hidden">
          <button type="button" className={roundButton("stage")} aria-pressed={panel} onClick={() => setPanel(!panel)} aria-label={`People, ${inside} in the call`} title="P"><UsersRound aria-hidden="true" />{inside > 1 ? <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-white px-1 text-center text-2xs font-semibold leading-[18px] text-[#14161c]">{inside}</span> : null}</button>
        </Labelled>
        <Labelled text="Chat"><button type="button" className={roundButton("stage")} onClick={chat} aria-label="Open the conversation"><MessageSquareText aria-hidden="true" /></button></Labelled>
        <Labelled text="More"><MoreMenu engine={engine} self={self} canShare={canShare} coarse={coarse} onPeople={() => setPanel(true)} onPictureInPicture={onPictureInPicture} onFullScreen={() => void (document.fullscreenElement ? document.exitFullscreen() : section.current?.requestFullscreen?.()?.catch(() => undefined))} /></Labelled>
        <Labelled text="Leave">
          <span className="flex">
            <button type="button" className={cn(roundButton("stage", "leave"), canEnd && "rounded-r-none")} onClick={() => onHangUp()} aria-label="Leave call"><PhoneOff aria-hidden="true" /></button>
            {canEnd ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><button type="button" aria-label="End the call for everybody" className="flex h-12 w-8 items-center justify-center rounded-r-full border-l border-white/25 bg-danger-600 outline-none hover:bg-danger-700 focus-visible:ring-2 focus-visible:ring-white/90"><ChevronUp className="size-4" aria-hidden="true" /></button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" sideOffset={12} className={stageMenu}>
                  <DropdownMenuItem onSelect={() => onHangUp()}><PhoneOff aria-hidden="true" />Leave, the others go on</DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onSelect={() => onHangUp(true)}><PhoneOff aria-hidden="true" />End for everybody</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </span>
        </Labelled>
      </footer>
    </section>
  );
}

function HeaderButton({ icon: Icon, label, hint, onClick, className }: { icon: LucideIcon; label: string; hint?: string; onClick: () => void; className?: string }) {
  return (
    <Tooltip content={hint ? `${label} (${hint})` : label} side="bottom">
      <button type="button" onClick={onClick} aria-label={label} className={cn("flex size-11 shrink-0 items-center justify-center rounded-lg text-white/80 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/90 md:size-9", className)}><Icon className="size-[18px]" aria-hidden="true" /></button>
    </Tooltip>
  );
}

const Labelled = ({ text, className, children }: { text: string; className?: string; children: React.ReactNode }) => (
  <div className={cn("flex min-w-12 flex-col items-center gap-1", className)}>{children}<span aria-hidden="true" className="whitespace-nowrap text-2xs text-white/70">{text}</span></div>
);

function MoreMenu({ engine, self, canShare, coarse, onPeople, onPictureInPicture, onFullScreen }: { engine: CallEngine; self: EngineParticipant | undefined; canShare: boolean; coarse: boolean; onPeople: () => void; onPictureInPicture: (() => void) | null; onFullScreen: () => void }) {
  const [open, setOpen] = React.useState(false);
  const devices = useDevices(open);
  const cameras = devices.filter((device) => device.kind === "videoinput").length;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild><button type="button" className={roundButton("stage")} aria-label="More options"><MoreHorizontal aria-hidden="true" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="center" side="top" sideOffset={12} className={cn(stageMenu, "w-72")}>
        <DropdownMenuItem className="sm:hidden" onSelect={onPeople}><UsersRound aria-hidden="true" />People and details</DropdownMenuItem>
        {canShare ? <DropdownMenuItem className="sm:hidden" onSelect={() => void engine.toggle("screen")}>{self?.screenEnabled ? <MonitorX aria-hidden="true" /> : <MonitorUp aria-hidden="true" />}{self?.screenEnabled ? "Stop sharing your screen" : "Share your screen"}</DropdownMenuItem> : null}
        {coarse && cameras > 1 && self?.videoEnabled ? <DropdownMenuItem onSelect={() => void engine.flipCamera()}><SwitchCamera aria-hidden="true" />Other camera</DropdownMenuItem> : null}
        {onPictureInPicture ? <DropdownMenuItem onSelect={onPictureInPicture}><PictureInPicture2 aria-hidden="true" />Open in its own window</DropdownMenuItem> : null}
        {document.fullscreenEnabled ? <DropdownMenuItem onSelect={onFullScreen}><Expand aria-hidden="true" />Full screen on or off</DropdownMenuItem> : null}
        <DropdownMenuItem onSelect={() => engine.saveData(!engine.saving)}>{engine.saving ? <Images aria-hidden="true" /> : <ImageOff aria-hidden="true" />}{engine.saving ? "Show others' video again" : "Hide others' video to save data"}</DropdownMenuItem>
        <div className="sm:hidden"><DropdownMenuSeparator /><DeviceItems kinds={["audioinput", "audiooutput", "videoinput"]} devices={devices} chosen={engine.devices} onPick={(kind, id) => void engine.pickDevice(kind, id)} /></div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Grid({ people, size, onPin, pinned, onMore }: { people: EngineParticipant[]; size: { width: number; height: number }; onPin: (person: EngineParticipant) => (() => void) | undefined; pinned: string | null; onMore: () => void }) {
  const limit = tileLimit(size.width);
  const crowded = people.length > limit;
  // Whoever speaks is always among those that are shown.
  const shown = crowded ? [...people.slice(0, limit - 1).filter((person) => !person.speaking), ...people.filter((person) => person.speaking)].slice(-(limit - 1)).sort((a, b) => people.indexOf(a) - people.indexOf(b)) : people;
  const tile = fitTiles(shown.length + (crowded ? 1 : 0), size.width, size.height);
  const box = { width: tile.width, height: tile.height };
  if (!tile.width) return null;
  return (
    <div className="flex size-full flex-wrap content-center items-center justify-center gap-2">
      {shown.map((person) => <CallTile key={person.identity} person={person} pinned={pinned === person.identity} onTogglePin={onPin(person)} style={box} className="transition-[width,height] duration-(--motion-panel)" />)}
      {crowded ? <button type="button" onClick={onMore} style={box} className="flex flex-col items-center justify-center gap-1 rounded-2xl bg-white/6 text-[13px] text-white/80 outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/90"><span className="text-title-3 font-semibold">+{people.length - shown.length}</span>Show everybody</button> : null}
    </div>
  );
}

/** One thing large, the faces beside or below it. */
function Focus({ strip, beside, pin, pinned, children }: { strip: EngineParticipant[]; beside: boolean; pin: (person: EngineParticipant) => (() => void) | undefined; pinned: string | null; children: React.ReactNode }) {
  return (
    <div className={cn("flex size-full gap-2", beside ? "flex-row" : "flex-col")}>
      <div className="min-h-0 min-w-0 flex-1">{children}</div>
      <div className={cn("flex shrink-0 gap-2", beside ? "w-48 flex-col overflow-y-auto xl:w-56" : "h-24 overflow-x-auto sm:h-28")}>
        {strip.slice(0, 24).map((person) => <CallTile key={person.identity} person={person} pinned={pinned === person.identity} onTogglePin={pin(person)} className={cn("shrink-0", beside ? "aspect-video w-full" : "aspect-[4/3] h-full sm:aspect-video")} />)}
      </div>
    </div>
  );
}

/** Nobody else is there yet, or not at the moment. */
function Alone({ call, waiting, gone, ringing, connected }: { call: CallView; waiting: boolean; gone: CallPerson[]; ringing: string[]; connected: boolean }) {
  const other = call.kind === "direct" ? call.participants.find((person) => person.userId !== call.startedById) : undefined;
  const missing = gone[0];
  const photo = usePhoto(missing?.userId ?? other?.userId);
  const name = missing?.name ?? call.title;
  const text = missing ? `${missing.name.split(" ")[0]} lost the connection. Waiting for them to come back…` : waiting ? (call.kind === "direct" ? "Calling…" : `Ringing ${ringing.slice(0, 3).join(", ")}${ringing.length > 3 ? ` and ${ringing.length - 3} more` : ""}`) : !connected ? "Connecting…" : ringing.length ? `Ringing ${ringing.slice(0, 3).join(", ")}` : "You're the only one here.";
  return (
    <div className="flex size-full flex-col items-center justify-center gap-6 pb-16 text-center">
      <span className="dark relative flex">
        {waiting ? <><span aria-hidden="true" className="absolute inset-0 rounded-full bg-white/20 animate-calling" /><span aria-hidden="true" className="absolute inset-0 rounded-full bg-white/20 animate-calling [animation-delay:1.2s]" /></> : null}
        <Avatar name={name} src={photo ?? undefined} className="size-28 text-4xl md:size-32" aria-hidden="true" />
      </span>
      <div><p className="text-title-3 font-semibold">{name}</p><p className="mt-1 text-body text-white/70">{text}</p></div>
    </div>
  );
}
