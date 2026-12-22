"use client";

/**
 * Video tile — attaches a LiveKit track to a <video> element. Renders
 * camera-off avatars, speaking rings, connection-quality dots, and name /
 * mic state overlays. No fake video: if the track isn't there, the avatar
 * shows.
 */

import * as React from "react";
import { MicOff, MonitorUp } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Track, type ConnectionQuality } from "livekit-client";
import { cn } from "@/lib/utils";

const QUALITY_STYLES: Record<string, string> = {
  excellent: "bg-emerald-400",
  good: "bg-emerald-400",
  fair: "bg-amber-400",
  poor: "bg-red-400",
  lost: "bg-red-500 animate-pulse",
  unknown: "bg-slate-400",
};

export interface VideoTileProps {
  identity: string;
  name: string;
  isLocal: boolean;
  videoEnabled: boolean;
  audioEnabled: boolean;
  screenShare?: boolean;
  speaking: boolean;
  connectionQuality?: ConnectionQuality;
  className?: string;
  attachVideo: (identity: string, element: HTMLVideoElement | null, source?: Track.Source) => void;
  pinned?: boolean;
  onTogglePin?: () => void;
}

export function VideoTile({
  identity,
  name,
  isLocal,
  videoEnabled,
  audioEnabled,
  screenShare,
  speaking,
  connectionQuality,
  className,
  attachVideo,
  pinned,
  onTogglePin,
}: VideoTileProps) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);

  React.useEffect(() => {
    const element = videoRef.current;
    if (!element) return;
    attachVideo(
      identity,
      element,
      screenShare ? Track.Source.ScreenShare : Track.Source.Camera,
    );
    return () => {
      attachVideo(identity, null);
    };
  }, [identity, videoEnabled, screenShare, attachVideo]);

  const quality = connectionQuality ? String(connectionQuality).toLowerCase() : "unknown";

  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-xl bg-surface-inverse ring-1 ring-white/10",
        speaking && "ring-2 ring-brand-400",
        pinned && "ring-2 ring-sky-400",
        className,
      )}
      data-participant={identity}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isLocal || screenShare ? true : isLocal}
        className={cn(
          "h-full w-full",
          videoEnabled || screenShare ? "object-cover" : "hidden",
          screenShare && "object-contain bg-slate-950",
        )}
      />

      {(!videoEnabled || screenShare === false) && !screenShare ? (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-slate-900 to-slate-950">
          <Avatar name={name} className="size-20 border border-white/10 shadow-xl text-2xl" />
        </div>
      ) : null}

      {/* name + mic pill */}
      <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-lg bg-black/55 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm">
        {!audioEnabled ? <MicOff className="size-3.5 text-red-400" aria-hidden="true" /> : null}
        <span className="truncate">
          {name}
          {isLocal ? " (you)" : ""}
        </span>
      </div>

      {/* connection quality */}
      <div className="absolute bottom-2 right-2 flex items-center gap-1" title={`Connection: ${quality}`}>
        <span className={cn("size-2 rounded-full", QUALITY_STYLES[quality] ?? QUALITY_STYLES.unknown)} />
      </div>

      {/* pin control */}
      {onTogglePin ? (
        <button
          type="button"
          onClick={onTogglePin}
          className="absolute right-2 top-2 rounded-lg bg-black/55 p-1.5 text-white opacity-0 backdrop-blur-sm transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
          aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`}
        >
          <MonitorUp className="size-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
