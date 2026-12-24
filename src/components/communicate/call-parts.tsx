"use client";

import * as React from "react";
import { Check, ChevronUp, Mic, MicOff, SignalLow, Video, VideoOff, Volume2, X } from "lucide-react";
import { ConnectionQuality } from "livekit-client";
import { useChat } from "@/components/communicate/chat-provider";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { formatDuration, type CallSeat, type CallView } from "@/lib/communicate/model";
import type { ChosenDevices, DeviceKind } from "@/lib/live/devices";
import type { LiveControls } from "@/lib/live/controls";
import type { EngineParticipant } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

/** What the full screen, the small window and the window of its own have in common. */

export interface CallPerson extends CallSeat {
  me: boolean;
  /** In the room right now; without it they are ringing, away or gone. */
  live: EngineParticipant | null;
}

/** The record says who belongs to the call, the room says who is there. */
export function mergePeople(call: CallView, live: EngineParticipant[], me: string | null): CallPerson[] {
  const byUser = new Map(live.map((person) => [person.id, person]));
  const seats: CallPerson[] = call.participants.map((seat) => ({ ...seat, me: seat.userId === me, live: byUser.get(seat.userId) ?? null }));
  // Already heard, not yet in the record.
  const known = new Set(seats.map((seat) => seat.userId));
  for (const person of live) if (!known.has(person.id)) seats.push({ id: person.identity, userId: person.id, name: person.name, status: "joined", away: false, me: person.isLocal, live: person });
  return seats;
}

export const usePhoto = (userId: string | null | undefined) => useChat((chat) => (userId ? (chat.presence[userId]?.photo ?? null) : null));

/** Counts by itself, so the rest of the call isn't drawn again every second. */
export function CallClock({ since, className }: { since: string; className?: string }) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span role="timer" className={cn("tabular-nums", className)}>{formatDuration(Math.max(0, now - new Date(since).getTime()) / 1000)}</span>;
}

/* ─── Microphone level ────────────────────────────────────────────────────── */

const LOUD = 0.045;

/**
 * How loud the own microphone is, ten times a second. It listens to a copy
 * of the track on this computer only, so it also notices somebody talking
 * while muted. Nothing of it is sent or kept.
 */
export function useMicLevel(microphone: MediaStreamTrack | null, muted: boolean, onLevel: (level: number) => void): boolean {
  const [talking, setTalking] = React.useState(false);
  const report = React.useRef(onLevel);
  React.useEffect(() => {
    report.current = onLevel;
  }, [onLevel]);
  React.useEffect(() => {
    if (!microphone || microphone.readyState !== "live" || typeof AudioContext === "undefined") return;
    const copy = microphone.clone();
    copy.enabled = true;
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(new MediaStream([copy])).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let loud = 0;
    let quiet = 0;
    const timer = window.setInterval(() => {
      if (context.state === "suspended") void context.resume().catch(() => undefined);
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const value of samples) sum += value * value;
      const level = Math.sqrt(sum / samples.length);
      report.current(muted ? 0 : Math.min(1, level * 7));
      if (!muted) return;
      loud = level > LOUD ? loud + 1 : Math.max(0, loud - 0.5);
      quiet = level > LOUD ? 0 : quiet + 1;
      // Half a second of speech, not a cough; gone again after four quiet ones.
      if (loud >= 5) setTalking(true);
      else if (quiet > 40) setTalking(false);
    }, 100);
    return () => {
      window.clearInterval(timer);
      copy.stop();
      void context.close().catch(() => undefined);
      setTalking(false);
    };
  }, [microphone, muted]);
  return talking;
}

/* ─── Controls ────────────────────────────────────────────────────────────── */

/** `stage` is always dark; `card` follows the theme. */
export type Look = "stage" | "card";

const base = "relative flex shrink-0 items-center justify-center rounded-full outline-none transition-[background-color,color,transform] duration-(--motion-fast) active:scale-95 focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40";
export const roundButton = (look: Look, tone: "plain" | "off" | "on" | "leave" = "plain") =>
  cn(
    base,
    look === "stage" ? "size-12 [&_svg]:size-5 focus-visible:ring-white/90" : "size-10 [&_svg]:size-[18px] focus-visible:ring-brand-500/70",
    tone === "leave" && "bg-danger-600 text-white hover:bg-danger-700 dark:hover:bg-danger-800",
    tone === "plain" && (look === "stage" ? "bg-white/12 text-white hover:bg-white/20" : "bg-surface-strong text-foreground hover:bg-border"),
    // Off is what others notice, so it stands out.
    tone === "off" && (look === "stage" ? "bg-white text-[#b02a30] hover:bg-white/90" : "bg-danger-50 text-danger-700 hover:bg-danger-100"),
    tone === "on" && "bg-brand-600 text-white hover:bg-brand-700 dark:hover:bg-brand-500",
  );

export function MicButton({ engine, self, look, hint, className }: { engine: LiveControls; self: EngineParticipant | undefined; look: Look; hint?: string; className?: string }) {
  const bar = React.useRef<HTMLSpanElement>(null);
  const on = self?.audioEnabled ?? false;
  const level = React.useCallback((value: number) => {
    if (bar.current) bar.current.style.transform = `scaleY(${value})`;
  }, []);
  useMicLevel(on ? engine.microphone : null, false, level);
  return (
    <button type="button" className={cn(roundButton(look, on ? "plain" : "off"), className)} disabled={engine.phase !== "connected"} onClick={() => void engine.toggle("mic")} aria-pressed={!on} aria-label={on ? "Mute" : "Unmute"} title={hint}>
      {on ? <Mic aria-hidden="true" /> : <MicOff aria-hidden="true" />}
      {/* Rises inside the microphone, so it is clear that something arrives. */}
      {on ? <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-[calc(50%-8px)] h-[9px] w-[5px] -translate-x-1/2 overflow-hidden rounded-full"><span ref={bar} className="absolute inset-0 origin-bottom scale-y-0 bg-[#3cc27a] transition-transform duration-100" /></span> : null}
    </button>
  );
}

export function CameraButton({ engine, self, look, hint, className }: { engine: LiveControls; self: EngineParticipant | undefined; look: Look; hint?: string; className?: string }) {
  const on = self?.videoEnabled ?? false;
  return (
    <button type="button" className={cn(roundButton(look, on ? "plain" : "off"), className)} disabled={engine.phase !== "connected"} onClick={() => void engine.toggle("camera")} aria-pressed={!on} aria-label={on ? "Switch camera off" : "Switch camera on"} title={hint}>
      {on ? <Video aria-hidden="true" /> : <VideoOff aria-hidden="true" />}
    </button>
  );
}

const LABEL: Record<DeviceKind, string> = { audioinput: "Microphone", audiooutput: "Speaker", videoinput: "Camera" };

export function useDevices(watching: boolean): MediaDeviceInfo[] {
  const [devices, setDevices] = React.useState<MediaDeviceInfo[]>([]);
  React.useEffect(() => {
    if (!watching) return;
    let active = true;
    // Names are only known once a device was allowed.
    const load = () => void navigator.mediaDevices?.enumerateDevices().then((list) => active && setDevices(list.filter((device) => device.deviceId)), () => undefined);
    load();
    navigator.mediaDevices?.addEventListener?.("devicechange", load);
    return () => {
      active = false;
      navigator.mediaDevices?.removeEventListener?.("devicechange", load);
    };
  }, [watching]);
  return devices;
}

export function DeviceItems({ kinds, devices, chosen, onPick }: { kinds: DeviceKind[]; devices: MediaDeviceInfo[]; chosen: ChosenDevices; onPick: (kind: DeviceKind, deviceId: string) => void }) {
  const shown = kinds.filter((kind) => devices.some((device) => device.kind === kind));
  if (shown.length === 0) return <p className="px-2.5 py-2 text-[13px] text-muted-foreground">No devices found.</p>;
  return shown.map((kind) => {
    const list = devices.filter((device) => device.kind === kind);
    const active = list.some((device) => device.deviceId === chosen[kind]) ? chosen[kind] : list[0]!.deviceId;
    return (
      <div key={kind} role="group" aria-label={LABEL[kind]}>
        <DropdownMenuLabel>{LABEL[kind]}</DropdownMenuLabel>
        {list.map((device, index) => (
          <DropdownMenuItem key={device.deviceId} role="menuitemradio" aria-checked={device.deviceId === active} onSelect={() => onPick(kind, device.deviceId)}>
            <Check className={cn("size-4 shrink-0", device.deviceId !== active && "invisible")} aria-hidden="true" /><span className="truncate">{device.label || `${LABEL[kind]} ${index + 1}`}</span>
          </DropdownMenuItem>
        ))}
      </div>
    );
  });
}

export const stageMenu = "dark z-[70] max-h-[min(70svh,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto text-foreground max-md:[&_[role^=menuitem]]:min-h-11";

/** The small arrow beside microphone and camera. */
export function DeviceArrow({ label, kinds, engine }: { label: string; kinds: DeviceKind[]; engine: LiveControls }) {
  const [open, setOpen] = React.useState(false);
  const devices = useDevices(open);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip content={label} hidden={open}>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={label} className="flex h-12 w-7 shrink-0 items-center justify-center rounded-r-full pr-1 text-white/80 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/90 data-[state=open]:bg-white/10"><ChevronUp className="size-4" aria-hidden="true" /></button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" side="top" sideOffset={12} className={cn(stageMenu, "w-72")}>
        <DeviceItems kinds={kinds} devices={devices} chosen={engine.devices} onPick={(kind, id) => void engine.pickDevice(kind, id)} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ─── Messages ────────────────────────────────────────────────────────────── */

/** One thing at a time, the most urgent first. */
export function CallNotice({ engine, self, look, className }: { engine: LiveControls; self: EngineParticipant | undefined; look: Look; className?: string }) {
  const muted = self !== undefined && !self.audioEnabled;
  const talking = useMicLevel(muted ? engine.microphone : null, true, () => undefined);
  const weak = self?.connectionQuality === ConnectionQuality.Poor && !engine.saving && !self.screenEnabled;
  const [putAside, setPutAside] = React.useState<string | null>(null);
  const notice =
    engine.soundBlocked ? { key: "sound", icon: Volume2, text: "The browser is holding back the sound.", action: { label: "Turn on sound", run: () => void engine.startSound() } }
    : engine.problem ? { key: "problem", icon: null, text: engine.problem, close: engine.dismissProblem }
    : talking ? { key: "talking", icon: MicOff, text: "You're muted, nobody hears you.", action: { label: "Unmute", run: () => void engine.toggle("mic") } }
    : engine.offer ? { key: "offer", icon: null, text: `${engine.offer.label} connected.`, action: { label: "Use it", run: () => void engine.takeOffer() }, close: engine.dismissOffer }
    : weak ? { key: "weak", icon: SignalLow, text: "Your connection is weak.", action: { label: "Hide others' video", run: () => engine.saveData(true) }, close: () => setPutAside("weak") }
    : null;
  if (!weak && putAside === "weak") setPutAside(null);
  if (!notice || notice.key === putAside) return null;
  const Icon = notice.icon;
  return (
    <div role={notice.key === "problem" ? "alert" : "status"} key={notice.key} className={cn("flex items-center gap-2.5 rounded-xl py-2 pl-3 pr-2 text-[13px] leading-5 animate-slide-up", look === "stage" ? "bg-[#2a2e38] text-white shadow-lg ring-1 ring-white/10" : "bg-surface-strong text-foreground", className)}>
      {Icon ? <Icon className="size-4 shrink-0" aria-hidden="true" /> : null}
      <p className="min-w-0 flex-1">{notice.text}</p>
      {notice.action ? <button type="button" onClick={notice.action.run} className={cn("shrink-0 rounded-lg px-2.5 py-1 font-semibold outline-none focus-visible:ring-2", look === "stage" ? "bg-white text-[#14161c] hover:bg-white/90 focus-visible:ring-white/90" : "bg-ink text-ink-foreground hover:bg-ink-hover focus-visible:ring-brand-500/70")}>{notice.action.label}</button> : null}
      {notice.close ? <button type="button" onClick={notice.close} aria-label="Dismiss" className="shrink-0 rounded-md p-1 opacity-80 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-current"><X className="size-4" aria-hidden="true" /></button> : null}
    </div>
  );
}
