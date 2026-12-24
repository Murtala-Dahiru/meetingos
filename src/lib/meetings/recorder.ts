import { type Room, RoomEvent, Track, type Participant, type RemoteTrack } from "livekit-client";

/**
 * Records the meeting in the host's browser: everyone's picture drawn onto
 * one canvas, everyone's sound mixed into one track. People and shared
 * screens that come later are picked up while it runs.
 */

export interface RecorderResult {
  blob: Blob;
  durationMs: number;
}

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 10;
const HEADER = 44;
const GAP = 10;
/** The server takes 500 MB; stop before that rather than lose everything. */
const MAX_BYTES = 470 * 1024 * 1024;
const MIME = ["video/webm;codecs=vp8,opus", "video/webm"];

interface Tile {
  participant: Participant;
  source: Track.Source;
}

/**
 * Calls back at a steady rate. The timers of a page slow down to one a second
 * when another tab is in front; those of a worker don't.
 */
function steadily(run: () => void, everyMs: number): () => void {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${everyMs})`], { type: "text/javascript" }));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = run;
    return () => worker.terminate();
  } catch {
    const timer = window.setInterval(run, everyMs);
    return () => window.clearInterval(timer);
  }
}

export class MeetingRecorder {
  private readonly canvas = document.createElement("canvas");
  /** On the page but invisible: LiveKit only sends video that is on screen. */
  private readonly stage = document.createElement("div");
  private readonly audio = new AudioContext();
  private readonly mix = this.audio.createMediaStreamDestination();
  private readonly voices = new Map<string, MediaStreamAudioSourceNode>();
  private readonly videos = new Map<string, { track: Track; element: HTMLVideoElement }>();
  private readonly chunks: Blob[] = [];
  private recorder: MediaRecorder | null = null;
  private stopDrawing: () => void = () => undefined;
  private startedAt = 0;
  private bytes = 0;

  constructor(
    private room: Room,
    private readonly title: string,
    private readonly onLimit: () => void,
  ) {
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.stage.setAttribute("aria-hidden", "true");
    this.stage.style.cssText = "position:fixed;left:0;bottom:0;opacity:0;pointer-events:none;z-index:-1";
  }

  static supported(): boolean {
    return typeof MediaRecorder !== "undefined" && MIME.some((type) => MediaRecorder.isTypeSupported(type));
  }

  async start(): Promise<void> {
    document.body.append(this.stage);
    // Keeps the sound track running while nobody has a microphone on.
    const silence = this.audio.createConstantSource();
    silence.offset.value = 0;
    silence.connect(this.mix);
    silence.start();
    await Promise.race([this.audio.resume(), new Promise((resolve) => window.setTimeout(resolve, 1500))]);
    if (this.audio.state !== "running") {
      this.dispose();
      throw new Error("The browser didn't allow recording sound.");
    }
    this.sync();
    for (const event of WATCHED) this.room.on(event, this.sync);
    this.draw();
    this.stopDrawing = steadily(() => this.draw(), 1000 / FPS);

    const stream = new MediaStream([...this.canvas.captureStream(FPS).getVideoTracks(), ...this.mix.stream.getAudioTracks()]);
    const recorder = new MediaRecorder(stream, {
      mimeType: MIME.find((type) => MediaRecorder.isTypeSupported(type)),
      videoBitsPerSecond: 1_500_000,
    });
    recorder.ondataavailable = (event) => {
      if (event.data.size === 0) return;
      this.chunks.push(event.data);
      this.bytes += event.data.size;
      if (this.bytes > MAX_BYTES) this.onLimit();
    };
    recorder.start(2000);
    this.recorder = recorder;
    this.startedAt = Date.now();
  }

  async stop(): Promise<RecorderResult> {
    const { recorder } = this;
    const durationMs = Date.now() - this.startedAt;
    if (recorder && recorder.state !== "inactive") {
      await new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
        recorder.stop();
      });
    }
    this.dispose();
    return { blob: new Blob(this.chunks, { type: "video/webm" }), durationMs };
  }

  dispose() {
    this.stopDrawing();
    for (const event of WATCHED) this.room.off(event, this.sync);
    for (const { track, element } of this.videos.values()) track.detach(element);
    this.videos.clear();
    this.voices.clear();
    this.stage.remove();
    if (this.audio.state !== "closed") void this.audio.close();
  }

  /** After a lost connection the meeting goes on in a new room object. */
  follow(room: Room) {
    for (const event of WATCHED) {
      this.room.off(event, this.sync);
      room.on(event, this.sync);
    }
    this.room = room;
    this.sync();
  }

  private people(): Participant[] {
    return [this.room.localParticipant, ...this.room.remoteParticipants.values()];
  }

  /** Follows who is there and what they send. */
  private readonly sync = () => {
    const voices = new Map<string, MediaStreamTrack>();
    const videos = new Map<string, Track>();
    for (const person of this.people()) {
      for (const publication of person.trackPublications.values()) {
        const { track, source } = publication;
        if (!track?.mediaStreamTrack) continue;
        const key = `${person.identity}/${source}/${track.mediaStreamTrack.id}`;
        if (track.kind === Track.Kind.Audio) voices.set(key, track.mediaStreamTrack);
        else if (!publication.isMuted) videos.set(key, track);
      }
    }
    for (const [key, node] of this.voices) {
      if (voices.has(key)) continue;
      node.disconnect();
      this.voices.delete(key);
    }
    for (const [key, track] of voices) {
      if (this.voices.has(key)) continue;
      const node = this.audio.createMediaStreamSource(new MediaStream([track]));
      node.connect(this.mix);
      this.voices.set(key, node);
    }
    for (const [key, item] of this.videos) {
      if (videos.has(key)) continue;
      item.track.detach(item.element);
      item.element.remove();
      this.videos.delete(key);
    }
    for (const [key, track] of videos) {
      if (this.videos.has(key)) continue;
      const element = document.createElement("video");
      element.muted = true;
      element.playsInline = true;
      element.style.cssText = "position:absolute;left:0;bottom:0;width:640px;height:360px";
      this.stage.append(element);
      (track as RemoteTrack).attach(element);
      this.videos.set(key, { track, element });
    }
  };

  private videoOf({ participant, source }: Tile): HTMLVideoElement | null {
    const id = participant.getTrackPublication(source)?.track?.mediaStreamTrack?.id;
    const element = this.videos.get(`${participant.identity}/${source}/${id}`)?.element;
    return element && element.readyState >= 2 && element.videoWidth > 0 ? element : null;
  }

  private draw() {
    const context = this.canvas.getContext("2d");
    if (!context) return;
    context.fillStyle = "#0c0d0f";
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.fillStyle = "#ffffff";
    context.font = "600 18px system-ui, sans-serif";
    context.textBaseline = "middle";
    context.fillText(this.title.slice(0, 80), GAP + 4, HEADER / 2);
    context.textAlign = "right";
    context.font = "400 15px system-ui, sans-serif";
    context.fillText(new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" }), WIDTH - GAP - 4, HEADER / 2);
    context.textAlign = "left";

    const people = this.people();
    const sharing = people.find((person) => person.isScreenShareEnabled);
    const cameras = people.map((participant) => ({ participant, source: Track.Source.Camera }));
    const area = { x: GAP, y: HEADER, width: WIDTH - 2 * GAP, height: HEIGHT - HEADER - GAP };
    if (sharing) {
      const strip = 210;
      this.tile(context, { participant: sharing, source: Track.Source.ScreenShare }, area.x, area.y, area.width - strip - GAP, area.height, false);
      const shown = cameras.slice(0, 5);
      const height = Math.min(strip * 0.5625, (area.height - GAP * (shown.length - 1)) / shown.length);
      shown.forEach((tile, index) => this.tile(context, tile, WIDTH - GAP - strip, area.y + index * (height + GAP), strip, height, true));
      return;
    }
    const columns = Math.ceil(Math.sqrt(cameras.length));
    const rows = Math.ceil(cameras.length / columns);
    const width = (area.width - GAP * (columns - 1)) / columns;
    const height = (area.height - GAP * (rows - 1)) / rows;
    cameras.forEach((tile, index) =>
      this.tile(context, tile, area.x + (index % columns) * (width + GAP), area.y + Math.floor(index / columns) * (height + GAP), width, height, true),
    );
  }

  private tile(context: CanvasRenderingContext2D, tile: Tile, x: number, y: number, width: number, height: number, cover: boolean) {
    const name = tile.participant.name || "Guest";
    context.save();
    context.beginPath();
    context.roundRect(x, y, width, height, 10);
    context.clip();
    context.fillStyle = "#1a1b1f";
    context.fillRect(x, y, width, height);
    const video = this.videoOf(tile);
    if (video) {
      const fit = cover ? Math.max : Math.min;
      const scale = fit(width / video.videoWidth, height / video.videoHeight);
      const w = video.videoWidth * scale;
      const h = video.videoHeight * scale;
      context.drawImage(video, x + (width - w) / 2, y + (height - h) / 2, w, h);
    } else {
      context.fillStyle = "#8b8d94";
      context.font = `600 ${Math.round(Math.min(width, height) / 4)}px system-ui, sans-serif`;
      context.textAlign = "center";
      context.fillText(initials(name), x + width / 2, y + height / 2);
      context.textAlign = "left";
    }
    context.font = "500 14px system-ui, sans-serif";
    const label = tile.source === Track.Source.ScreenShare ? `${name}'s screen` : name;
    context.fillStyle = "rgba(0,0,0,0.6)";
    context.fillRect(x + 8, y + height - 32, context.measureText(label).width + 16, 24);
    context.fillStyle = "#ffffff";
    context.fillText(label, x + 16, y + height - 20);
    context.restore();
  }
}

const WATCHED = [
  RoomEvent.TrackSubscribed,
  RoomEvent.TrackUnsubscribed,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
  RoomEvent.LocalTrackPublished,
  RoomEvent.LocalTrackUnpublished,
  RoomEvent.ParticipantDisconnected,
] as const;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
