"use client";

/**
 * One person's picture, or their initials while the camera is off. The tile
 * follows the track itself: a new track is attached, the old one released.
 */

import * as React from "react";
import { Expand, Hand, MicOff, Pin, PinOff, Shrink, SignalLow, ZoomIn } from "lucide-react";
import { ConnectionQuality, type Track } from "livekit-client";
import { Avatar } from "@/components/ui/avatar";
import { canPreviewOwnScreen, type EngineParticipant, type RoomSound } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

function TrackVideo({ track, mirrored, fit, className }: { track: Track; mirrored?: boolean; fit: "cover" | "contain" | "actual"; className?: string }) {
  const ref = React.useRef<HTMLVideoElement | null>(null);
  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  // The sound comes from RoomAudio, once per person.
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={cn(fit === "actual" ? "block max-w-none" : "absolute inset-0 h-full w-full", fit === "cover" ? "object-cover" : "object-contain", mirrored && "-scale-x-100", className)}
    />
  );
}

export function VideoTile({
  participant,
  pinned,
  onTogglePin,
  photo,
  caption = true,
  className,
  style,
}: {
  participant: EngineParticipant;
  pinned?: boolean;
  onTogglePin?: () => void;
  /** Their picture, for when the camera is off. */
  photo?: string | null;
  /** Without the name: where it is written beside the tile already. */
  caption?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { name, isLocal, camera, audioEnabled, speaking, handRaisedAt, connectionQuality } = participant;
  const lost = connectionQuality === ConnectionQuality.Lost && !isLocal;
  const weak = connectionQuality === ConnectionQuality.Poor || connectionQuality === ConnectionQuality.Lost;
  const role = participant.role === "host" ? "Host" : participant.role === "cohost" ? "Co-host" : participant.role === "guest" ? "Guest" : null;
  return (
    <div
      data-participant={participant.identity}
      style={style}
      className={cn(
        "group relative min-h-0 min-w-0 overflow-hidden rounded-2xl bg-[#1a1d24] ring-1 ring-white/5 transition-shadow duration-200 [container-type:size]",
        speaking && "ring-[3px] ring-[#7c93ff]",
        className,
      )}
    >
      {camera ? (
        <TrackVideo track={camera} mirrored={isLocal} fit="cover" />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="dark contents">
            <Avatar name={name} src={photo ?? undefined} className="size-[clamp(2.5rem,22cqmin,7rem)] text-[clamp(0.9rem,8cqmin,2.4rem)]" />
          </span>
        </div>
      )}
      {lost ? <p role="status" className="absolute inset-0 flex items-end justify-center bg-black/50 pb-10 text-xs font-medium text-white/90">Lost their connection</p> : null}
      {caption ? <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-lg bg-black/60 px-2 py-1 text-xs font-medium text-white">
        {handRaisedAt ? <Hand className="size-3.5 shrink-0 text-amber-300" aria-label="Hand raised" /> : null}
        {audioEnabled ? null : <MicOff className="size-3.5 shrink-0 text-red-400" aria-label="Muted" />}
        {weak ? <SignalLow className="size-3.5 shrink-0 text-amber-300" aria-label="Weak connection" /> : null}
        <span className="truncate">
          {name}
          {isLocal ? " (you)" : ""}
        </span>
        {/* Said once per tile, and only where there is room for it. */}
        {role ? <span className="hidden shrink-0 font-normal text-white/65 [@container(min-width:240px)]:inline">{role}</span> : null}
      </div> : null}
      {onTogglePin ? (
        <button
          type="button"
          onClick={onTogglePin}
          aria-pressed={pinned}
          aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`}
          className="absolute right-1.5 top-1.5 rounded-lg bg-black/60 p-1.5 text-white opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 aria-pressed:opacity-100 [@media(hover:none)]:opacity-70"
        >
          {pinned ? <PinOff className="size-3.5" aria-hidden="true" /> : <Pin className="size-3.5" aria-hidden="true" />}
        </button>
      ) : null}
    </div>
  );
}

/** `plain` is only the picture: for small windows. */
export function ScreenTile({ participant, onStop, plain = false }: { participant: EngineParticipant; onStop: () => void; plain?: boolean }) {
  const [actual, setActual] = React.useState(false);
  const frame = React.useRef<HTMLDivElement>(null);
  if (participant.isLocal) {
    const preview = canPreviewOwnScreen(participant.screen);
    return (
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-hidden rounded-xl bg-[#1a1d24] p-6 text-center ring-1 ring-white/10">
        {preview && participant.screen ? <TrackVideo track={participant.screen} fit="contain" className="opacity-35" /> : null}
        <p className="relative text-sm font-medium">Everyone sees {preview ? "this window" : "your screen"}</p>
        <button type="button" onClick={onStop} className="relative rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-[#14161c] outline-none hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#1a1d24]">
          Stop sharing
        </button>
      </div>
    );
  }
  const tool = "flex size-8 items-center justify-center rounded-lg bg-black/70 text-white outline-none hover:bg-black/85 focus-visible:ring-2 focus-visible:ring-white/90 max-md:size-10 [&_svg]:size-4";
  return (
    <div ref={frame} data-screen-share={participant.identity} className="group/screen relative min-h-0 flex-1 overflow-hidden rounded-xl bg-black ring-1 ring-white/10">
      {participant.screen ? (
        actual ? (
          <div tabIndex={0} role="region" aria-label={`${participant.name}'s screen in its real size, scroll to move`} className="absolute inset-0 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"><TrackVideo track={participant.screen} fit="actual" /></div>
        ) : (
          <TrackVideo track={participant.screen} fit="contain" />
        )
      ) : null}
      <p className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-lg bg-black/60 px-2 py-1 text-xs font-medium text-white">{participant.name}&apos;s screen</p>
      {plain ? null : (
        <div className="absolute right-2 top-2 flex gap-1.5 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-within:opacity-100 [@media(hover:hover)]:group-hover/screen:opacity-100">
          <button type="button" className={tool} aria-pressed={actual} aria-label={actual ? "Fit the shared screen into the window" : "Show the shared screen in its real size"} title={actual ? "Fit" : "Real size"} onClick={() => setActual(!actual)}>{actual ? <Shrink aria-hidden="true" /> : <ZoomIn aria-hidden="true" />}</button>
          {typeof document !== "undefined" && document.fullscreenEnabled ? (
            <button type="button" className={tool} aria-label="Shared screen on the whole display, or back" title="Whole display" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : frame.current?.requestFullscreen().catch(() => undefined))}><Expand aria-hidden="true" /></button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Sound({ track }: { track: Track }) {
  const ref = React.useRef<HTMLAudioElement | null>(null);
  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  return <audio ref={ref} autoPlay />;
}

/** What everyone else says. Mounted once, whatever the screen looks like. */
export function RoomAudio({ sounds }: { sounds: RoomSound[] }) {
  return (
    <div hidden>
      {sounds.map((sound) => (
        <Sound key={sound.key} track={sound.track} />
      ))}
    </div>
  );
}
