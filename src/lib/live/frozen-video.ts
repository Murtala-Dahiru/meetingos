import { type LocalTrack, type Room, Track } from "livekit-client";

/**
 * After a bad moment (an overloaded computer, a network that stalled) a
 * browser can go on believing that next to nothing fits through the line. It
 * then stops sending pictures for good: everybody sees a frozen camera while
 * its owner sees nothing wrong. A new connection measures the line again.
 */

const CHECK_MS = 4_000;
/** This many checks without a single picture count as frozen. */
const FROZEN_CHECKS = 3;
/** A line that really is this bad shouldn't also be interrupted all the time. */
const FIRST_PAUSE_MS = 60_000;
const LONGEST_PAUSE_MS = 10 * 60_000;

export interface VideoLayer {
  active: boolean;
  framesSent: number;
  limitedBy: string;
}

/** What one check found. `frozen` counts the checks in a row in which nothing went out although it should have. */
export interface VideoWatch {
  sent: number;
  frozen: number;
}

export function judgeVideo(before: VideoWatch | null, layers: VideoLayer[]): VideoWatch {
  const sent = layers.reduce((sum, layer) => sum + layer.framesSent, 0);
  // Layers nobody watches are switched off on purpose.
  const starved = layers.some((layer) => layer.active && layer.limitedBy === "bandwidth");
  return { sent, frozen: before && starved && sent === before.sent ? before.frozen + 1 : 0 };
}

async function layersOf(track: LocalTrack): Promise<VideoLayer[]> {
  const layers: VideoLayer[] = [];
  (await track.sender?.getStats())?.forEach((entry: { type: string; active?: boolean; framesSent?: number; qualityLimitationReason?: string }) => {
    if (entry.type === "outbound-rtp") layers.push({ active: entry.active ?? true, framesSent: entry.framesSent ?? 0, limitedBy: entry.qualityLimitationReason ?? "none" });
  });
  return layers;
}

/** Watches the own pictures of whatever room is current. Returns how to stop. */
export function watchFrozenVideo(current: () => Room | null): () => void {
  const watched = new WeakMap<LocalTrack, VideoWatch>();
  let pause = FIRST_PAUSE_MS;
  let quietUntil = 0;
  const check = async () => {
    const room = current();
    if (!room || room.state !== "connected" || room.remoteParticipants.size === 0) return;
    for (const publication of room.localParticipant.videoTrackPublications.values()) {
      const { track } = publication;
      if (!track || publication.isMuted || (publication.source !== Track.Source.Camera && publication.source !== Track.Source.ScreenShare)) continue;
      const found = judgeVideo(watched.get(track) ?? null, await layersOf(track));
      watched.set(track, found);
      if (found.frozen < FROZEN_CHECKS || Date.now() < quietUntil || current() !== room) continue;
      quietUntil = Date.now() + pause;
      pause = Math.min(pause * 2, LONGEST_PAUSE_MS);
      watched.delete(track);
      // Rebuilds the connection and publishes the same tracks again, without asking for a device or a screen.
      (room as unknown as { engine?: { reconnect?: () => void } }).engine?.reconnect?.();
      return;
    }
  };
  const timer = window.setInterval(() => void check().catch(() => undefined), CHECK_MS);
  return () => window.clearInterval(timer);
}
