"use client";

/**
 * The meeting engine — one hook that owns the real LiveKit room session.
 *
 * Everything on the live-meeting screen flows from here: media publication
 * (camera/mic/screen), remote subscriptions, connection quality,
 * reconnection state, data-channel events (chat/reactions/hand-raise/
 * moderation), and participant lifecycle. No simulated participants, no
 * fake connection states — every state comes from the LiveKit room itself.
 */

import * as React from "react";
import {
  ConnectionQuality,
  ConnectionState,
  DisconnectReason,
  LocalVideoTrack,
  RemoteVideoTrack,
  RemoteParticipant,
  RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
} from "livekit-client";

export interface MeetingJoinInfo {
  token: string;
  wsUrl: string;
  meetingId: string;
  title: string;
  participant: { id: string; identity: string; name: string; role: string };
}

export interface EngineParticipant {
  identity: string;
  name: string;
  role: string;
  isLocal: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenEnabled: boolean;
  speaking: boolean;
  handRaised: boolean;
  connectionQuality: ConnectionQuality;
  connectionState: ConnectionState;
}

export interface ChatMessage {
  id: string;
  participantId: string;
  name: string;
  role: string;
  body: string;
  seq: number;
  createdAt: number;
}

export interface FloatingReaction {
  id: string;
  emoji: string;
  name: string;
  at: number;
}

export type EngineStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "failed"
  | "ended"
  | "kicked";

interface DataMessage {
  kind: "chat" | "reaction" | "hand" | "moderation" | "meta";
  from: string;
  fromName: string;
  role?: string;
  payload: unknown;
  seq?: number;
  at: number;
}

const REACTION_LIFETIME_MS = 4000;
const MAX_REACTIONS = 60;

export function useMeetingEngine() {
  const roomRef = React.useRef<Room | null>(null);
  const chatSeqRef = React.useRef(0);
  const qualityRef = React.useRef<Map<string, ConnectionQuality>>(new Map());

  const [status, setStatus] = React.useState<EngineStatus>("idle");
  const [disconnectReason, setDisconnectReason] = React.useState<string | null>(null);
  const [participants, setParticipants] = React.useState<EngineParticipant[]>([]);
  const [activeSpeakerId, setActiveSpeakerId] = React.useState<string | null>(null);
  const [localTracksReady, setLocalTracksReady] = React.useState(false);
  const [chat, setChat] = React.useState<ChatMessage[]>([]);
  const [unreadChatCount, setUnreadChatCount] = React.useState(0);
  const [reactions, setReactions] = React.useState<FloatingReaction[]>([]);
  const [handRaisedIds, setHandRaisedIds] = React.useState<Set<string>>(new Set());
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [micError, setMicError] = React.useState<string | null>(null);
  const [screenError, setScreenError] = React.useState<string | null>(null);
  const [moderationNotice, setModerationNotice] = React.useState<string | null>(null);
  // Recording states declared early: the data-message handler below flips
  // remoteRecording when a host elsewhere in the meeting starts recording.
  const [recording, setRecording] = React.useState(false);
  const [remoteRecording, setRemoteRecording] = React.useState(false);
  const [recordingError, setRecordingError] = React.useState<string | null>(null);
  const [recordingUploading, setRecordingUploading] = React.useState(false);
  const [lastRecordingId, setLastRecordingId] = React.useState<string | null>(null);

  // ----- helpers -----------------------------------------------------------

  const snapshotParticipants = React.useCallback((): EngineParticipant[] => {
    const room = roomRef.current;
    if (!room) return [];
    const list: EngineParticipant[] = [];
    const local = room.localParticipant;
    list.push({
      identity: local.identity,
      name: local.name || "You",
      role: (local.metadata ? (JSON.parse(local.metadata).role as string) : "participant") ?? "participant",
      isLocal: true,
      audioEnabled: local.isMicrophoneEnabled,
      videoEnabled: local.isCameraEnabled,
      screenEnabled: local.isScreenShareEnabled,
      speaking: room.activeSpeakers.some((s) => s.identity === local.identity),
      handRaised: handRaisedIds.has(local.identity),
      connectionQuality: qualityRef.current.get(local.identity) ?? ConnectionQuality.Unknown,
      connectionState: room.state,
    });
    for (const p of room.remoteParticipants.values()) {
      let meta: { role?: string; name?: string } = {};
      try {
        meta = p.metadata ? JSON.parse(p.metadata) : {};
      } catch {
        meta = {};
      }
      const cam = p.getTrackPublication(Track.Source.Camera);
      const mic = p.getTrackPublication(Track.Source.Microphone);
      const screen = p.getTrackPublication(Track.Source.ScreenShare);
      list.push({
        identity: p.identity,
        name: p.name || meta.name || "Guest",
        role: meta.role ?? "participant",
        isLocal: false,
        audioEnabled: Boolean(mic?.isSubscribed && !mic.isMuted),
        videoEnabled: Boolean(cam?.isSubscribed && !cam.isMuted),
        screenEnabled: Boolean(screen?.isSubscribed),
        speaking: room.activeSpeakers.some((s) => s.identity === p.identity),
        handRaised: handRaisedIds.has(p.identity),
        connectionQuality: qualityRef.current.get(p.identity) ?? ConnectionQuality.Unknown,
        connectionState: room.state,
      });
    }
    return list;
  }, [handRaisedIds]);

  const refresh = React.useCallback(() => {
    setParticipants(snapshotParticipants());
  }, [snapshotParticipants]);

  const handleDataMessage = React.useCallback((msg: DataMessage) => {
    if (msg.kind === "chat") {
      const chatMsg = msg.payload as { body: string; id?: string };
      setChat((current) => [
        ...current,
        {
          id: msg.payload && typeof msg.payload === "object" && "id" in (msg.payload as object) ? String((msg.payload as { id?: string }).id) : `dc_${msg.at}_${msg.from}`,
          participantId: msg.from,
          name: msg.fromName,
          role: msg.role ?? "participant",
          body: chatMsg.body,
          seq: msg.seq ?? chatSeqRef.current,
          createdAt: msg.at,
        },
      ]);
      setUnreadChatCount((c) => c + 1);
    } else if (msg.kind === "reaction") {
      const emoji = String(msg.payload);
      setReactions((current) => [
        ...current.slice(-MAX_REACTIONS),
        { id: `${msg.at}_${msg.from}`, emoji, name: msg.fromName, at: Date.now() },
      ]);
    } else if (msg.kind === "hand") {
      const raised = Boolean(msg.payload);
      setHandRaisedIds((current) => {
        const next = new Set(current);
        if (raised) next.add(msg.from);
        else next.delete(msg.from);
        return next;
      });
    } else if (msg.kind === "moderation") {
      const notice = msg.payload as { type: string; message?: string };
      if (notice.type === "mute-request") {
        setModerationNotice(`${msg.fromName} asked everyone to mute. You stay in control.`);
        // The host REQUESTED a mute; the local user stays in control — but we
        // surface it prominently. Force-muting another user's mic is not done.
      } else if (notice.type === "removed") {
        setModerationNotice("You were removed from the meeting by the host.");
      } else if (notice.type === "recording-started") {
        setRemoteRecording(true);
        if (notice.message) setModerationNotice(notice.message);
      } else if (notice.type === "recording-stopped") {
        setRemoteRecording(false);
      }
    }
  }, []);

  // ----- lifecycle ---------------------------------------------------------

  const connect = React.useCallback(
    async (join: MeetingJoinInfo, options: { withCamera: boolean; withMic: boolean }) => {
      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        publishDefaults: {
          videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
          dtx: true,
          red: true,
        },
      });
      roomRef.current = room;

      // Data channel: chat / reactions / hand raise / moderation.
      room.on(
        RoomEvent.DataReceived,
        (payload: Uint8Array) => {
          try {
            const msg = JSON.parse(new TextDecoder().decode(payload)) as DataMessage;
            handleDataMessage(msg);
          } catch {
            // Ignore malformed payloads.
          }
        },
      );
      room.on(RoomEvent.ParticipantConnected, refresh);
      room.on(RoomEvent.ParticipantDisconnected, refresh);
      room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        setActiveSpeakerId(speakers[0]?.identity ?? null);
        refresh();
      });
      room.on(RoomEvent.TrackSubscribed, refresh);
      room.on(RoomEvent.TrackUnsubscribed, refresh);
      room.on(RoomEvent.TrackMuted, refresh);
      room.on(RoomEvent.TrackUnmuted, refresh);
      room.on(RoomEvent.ParticipantMetadataChanged, refresh);
      room.on(
        RoomEvent.ConnectionQualityChanged,
        (quality: ConnectionQuality, participant: { identity: string }) => {
          qualityRef.current.set(participant.identity, quality);
          refresh();
        },
      );
      room.on(RoomEvent.MediaDevicesError, () => {
        setCameraError("A media device stopped responding. Try switching devices.");
      });
      room.on(RoomEvent.LocalTrackPublished, refresh);
      room.on(RoomEvent.LocalTrackUnpublished, refresh);
      room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
        if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
          setStatus("kicked");
          setDisconnectReason("You were removed from the meeting by the host.");
        } else if (reason === DisconnectReason.ROOM_DELETED) {
          setStatus("ended");
          setDisconnectReason("The host ended the meeting for everyone.");
        } else if (reason === DisconnectReason.CLIENT_INITIATED) {
          setStatus("disconnected");
        } else {
          setStatus("reconnecting");
          setDisconnectReason("Connection lost — trying to reconnect…");
        }
      });
      room.on(RoomEvent.Reconnecting, () => {
        setStatus("reconnecting");
        setDisconnectReason("Connection lost — reconnecting…");
      });
      room.on(RoomEvent.Reconnected, () => {
        setStatus("connected");
        setDisconnectReason(null);
      });
      room.on(RoomEvent.Connected, () => {
        setStatus("connected");
        setDisconnectReason(null);
      });

      try {
        setStatus("connecting");
        await room.connect(join.wsUrl, join.token);

        // Publish local media (audio-first; camera optional).
        if (options.withMic) {
          try {
            await room.localParticipant.setMicrophoneEnabled(true);
          } catch (error) {
            setMicError(
              error instanceof Error && error.name === "NotAllowedError"
                ? "Microphone permission was denied. Allow mic access in your browser to be heard."
                : "No microphone available — you joined in listen-only audio.",
            );
          }
        }
        if (options.withCamera) {
          try {
            await room.localParticipant.setCameraEnabled(true);
          } catch (error) {
            setCameraError(
              error instanceof Error && error.name === "NotAllowedError"
                ? "Camera permission was denied. Allow camera access to share video."
                : "No camera available — you joined with audio only.",
            );
          }
        }
        setLocalTracksReady(true);
        refresh();
      } catch (error) {
        console.error("room connect failed", error);
        setStatus("failed");
        setDisconnectReason(
          error instanceof Error
            ? `Couldn't reach the meeting: ${error.message}`
            : "Couldn't reach the meeting. Try again.",
        );
      }
    },
    [handleDataMessage, refresh],
  );

  // Track-level device interruptions (camera unplugged mid-call).
  React.useEffect(() => {
    const room = roomRef.current;
    if (!room) return;
    const onLocalTrackUnpublished = (track: LocalVideoTrack, pub: RemoteTrackPublication) => {
      if (track.source === Track.Source.Camera) {
        setCameraError("Your camera stopped. Re-enable it from the toolbar.");
      }
      void pub;
    };
    room.on(RoomEvent.LocalTrackUnpublished, onLocalTrackUnpublished as never);
    return () => {
      room.off(RoomEvent.LocalTrackUnpublished, onLocalTrackUnpublished as never);
    };
  }, [localTracksReady]);

  // Sweep expired floating reactions.
  React.useEffect(() => {
    if (reactions.length === 0) return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setReactions((current) => current.filter((r) => now - r.at < REACTION_LIFETIME_MS));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [reactions]);

  // ----- actions -----------------------------------------------------------

  const sendOverDataChannel = React.useCallback(
    (msg: Omit<DataMessage, "at" | "from" | "fromName">) => {
      const room = roomRef.current;
      if (!room) return;
      const full: DataMessage = {
        ...msg,
        from: room.localParticipant.identity,
        fromName: room.localParticipant.name || "You",
        at: Date.now(),
      };
      const encoded = new TextEncoder().encode(JSON.stringify(full));
      room.localParticipant.publishData(encoded, { reliable: true });
    },
    [],
  );

  const toggleMic = React.useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    const next = !room.localParticipant.isMicrophoneEnabled;
    try {
      await room.localParticipant.setMicrophoneEnabled(next);
      setMicError(next ? null : micError);
      if (next) setMicError(null);
      refresh();
    } catch {
      setMicError("Couldn't switch the microphone. Check device permissions.");
    }
  }, [micError, refresh]);

  const toggleCamera = React.useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    const next = !room.localParticipant.isCameraEnabled;
    try {
      await room.localParticipant.setCameraEnabled(next);
      if (next) setCameraError(null);
      refresh();
    } catch {
      setCameraError("Couldn't switch the camera. Check device permissions.");
    }
  }, [refresh]);

  const toggleScreenShare = React.useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    const next = !room.localParticipant.isScreenShareEnabled;
    try {
      await room.localParticipant.setScreenShareEnabled(next);
      setScreenError(null);
      refresh();
    } catch (error) {
      setScreenError(
        error instanceof Error && error.name === "NotAllowedError"
          ? "Screen sharing was cancelled or blocked by the browser."
          : "Screen sharing failed. Try again.",
      );
    }
  }, [refresh]);

  const switchDevice = React.useCallback(
    async (kind: "audioinput" | "audiooutput" | "videoinput", deviceId: string) => {
      const room = roomRef.current;
      if (!room) return;
      try {
        if (kind === "audioinput") {
          await room.switchActiveDevice("audioinput", deviceId);
        } else if (kind === "videoinput") {
          await room.switchActiveDevice("videoinput", deviceId);
          refresh();
        } else if (kind === "audiooutput" && typeof (room as unknown as { setAudioOutput?: (id: string) => Promise<void> }).setAudioOutput === "function") {
          await (room as unknown as { setAudioOutput: (id: string) => Promise<void> }).setAudioOutput(deviceId);
        }
      } catch {
        setCameraError("Couldn't switch devices. The device may be in use.");
      }
    },
    [refresh],
  );

  const sendChat = React.useCallback(
    async (body: string) => {
      const trimmed = body.trim().slice(0, 1000);
      if (!trimmed) return;
      const room = roomRef.current;
      if (!room) return;
      const seq = ++chatSeqRef.current;
      const id = `local_${seq}`;
      // Instant delivery over the data channel, durable copy via the API.
      sendOverDataChannel({ kind: "chat", payload: { body: trimmed, id }, seq });
      setChat((current) => [
        ...current,
        {
          id,
          participantId: room.localParticipant.identity,
          name: room.localParticipant.name || "You",
          role: (room.localParticipant.metadata ? (JSON.parse(room.localParticipant.metadata).role as string) : "participant") ?? "participant",
          body: trimmed,
          seq,
          createdAt: Date.now(),
        },
      ]);
      // Persist (best effort — history survives reconnects).
      void fetch(`/api/meetings/${meetingIdFromRoom(room)}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: trimmed, seq }),
      }).catch(() => undefined);
    },
    [sendOverDataChannel],
  );

  const sendReaction = React.useCallback(
    (emoji: string) => {
      sendOverDataChannel({ kind: "reaction", payload: emoji });
      setReactions((current) => [
        ...current.slice(-MAX_REACTIONS),
        { id: `local_${Date.now()}`, emoji, name: "You", at: Date.now() },
      ]);
    },
    [sendOverDataChannel],
  );

  const toggleHand = React.useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const raised = !handRaisedIds.has(room.localParticipant.identity);
    sendOverDataChannel({ kind: "hand", payload: raised });
    setHandRaisedIds((current) => {
      const next = new Set(current);
      if (raised) next.add(room.localParticipant.identity);
      else next.delete(room.localParticipant.identity);
      return next;
    });
  }, [handRaisedIds, sendOverDataChannel]);

  const leave = React.useCallback(async (endForEveryone: boolean) => {
    const room = roomRef.current;
    if (!room) return;
    if (endForEveryone) {
      // Host "end for everyone": server closes the room for all.
      const meetingId = meetingIdFromRoom(room);
      await fetch(`/api/meetings/${meetingId}/host`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "end" }),
      }).catch(() => undefined);
    }
    await room.disconnect();
    setStatus(endForEveryone ? "ended" : "disconnected");
  }, []);

  const attachVideo = React.useCallback(
    (identity: string, element: HTMLVideoElement | null, source: Track.Source = Track.Source.Camera) => {
      const room = roomRef.current;
      if (!room || !element) return;
      if (identity === room.localParticipant.identity) {
        const pub = room.localParticipant.getTrackPublication(source);
        if (pub?.track) {
          pub.track.attach(element);
        }
        return;
      }
      const remote = room.remoteParticipants.get(identity);
      if (!remote) return;
      const pub = remote.getTrackPublication(source);
      if (pub?.track) {
        pub.track.attach(element);
      } else {
        element.srcObject = null;
      }
    },
    [],
  );

  const detachAll = React.useCallback(() => {
    roomRef.current?.localParticipant.removeAllListeners?.();
    roomRef.current = null;
  }, []);

  // ----- host recording (REAL: MediaRecorder on a composited stream) -----

  interface RecorderBundle {
    recorder: MediaRecorder;
    chunks: Blob[];
    audioContext: AudioContext;
    canvas: HTMLCanvasElement;
    drawInterval: number;
    videoElements: Map<string, HTMLVideoElement>;
    startedAt: number;
    mime: string;
  }
  const recorderRef = React.useRef<RecorderBundle | null>(null);

  const drawFrame = React.useCallback((bundle: RecorderBundle) => {
    const room = roomRef.current;
    const ctx = bundle.canvas.getContext("2d");
    if (!room || !ctx) return;
    const W = bundle.canvas.width;
    const H = bundle.canvas.height;
    ctx.fillStyle = "#020617";
    ctx.fillRect(0, 0, W, H);

    const tiles = [room.localParticipant, ...room.remoteParticipants.values()];
    const count = tiles.length;
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    const gap = 12;
    const headerH = 56;
    const cellW = (W - gap * (cols + 1)) / cols;
    const cellH = (H - headerH - gap * (rows + 1)) / rows;

    // Header: meeting title + REC indicator + clock.
    ctx.fillStyle = "#f8fafc";
    ctx.font = "600 24px system-ui, sans-serif";
    ctx.fillText(room.name ?? "MeetingOS meeting", gap + 4, 38);
    const clock = new Date().toLocaleTimeString();
    ctx.fillStyle = "#f87171";
    ctx.beginPath();
    ctx.arc(W - 150, 30, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f8fafc";
    ctx.font = "500 20px system-ui, sans-serif";
    ctx.fillText(`REC ${clock}`, W - 134, 38);

    tiles.forEach((participant, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x = gap + col * (cellW + gap);
      const y = headerH + gap + row * (cellH + gap);

      const video = bundle.videoElements.get(participant.identity);
      const hasVideo = video && video.readyState >= 2 && video.videoWidth > 0;
      if (hasVideo) {
        // Cover-fit the video into the cell.
        const vr = video.videoWidth / video.videoHeight;
        const cr = cellW / cellH;
        let dw = cellW;
        let dh = cellH;
        if (vr > cr) dw = cellH * vr;
        else dh = cellW / vr;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, cellW, cellH, 10);
        ctx.clip();
        ctx.drawImage(video, x + (cellW - dw) / 2, y + (cellH - dh) / 2, dw, dh);
        ctx.restore();
      } else {
        ctx.fillStyle = "#0f172a";
        ctx.beginPath();
        ctx.roundRect(x, y, cellW, cellH, 10);
        ctx.fill();
        const name = participant.name || "Guest";
        const initials = name.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("");
        ctx.fillStyle = "#334155";
        ctx.font = "700 48px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(initials || "?", x + cellW / 2, y + cellH / 2);
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
      }

      // Name pill.
      const label = participant.isLocal ? `${participant.name || "You"} (host view)` : participant.name || "Guest";
      ctx.font = "500 16px system-ui, sans-serif";
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = "rgba(2,6,23,0.72)";
      ctx.beginPath();
      ctx.roundRect(x + 8, y + cellH - 34, tw + 20, 26, 13);
      ctx.fill();
      ctx.fillStyle = "#e2e8f0";
      ctx.fillText(label, x + 18, y + cellH - 15);
    });
  }, []);

  const startRecording = React.useCallback(async () => {
    const room = roomRef.current;
    if (!room || recorderRef.current) return;
    setRecordingError(null);
    try {
      // Audio: mix local mic + every subscribed remote mic through Web Audio.
      const audioContext = new AudioContext();
      const destination = audioContext.createMediaStreamDestination();
      const sources: MediaStreamAudioSourceNode[] = [];
      // Unlock audio (we run inside a click gesture; headless pages start
      // suspended, and a dead audio track can stall MediaRecorder's muxer).
      const localPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const localAudio = (localPub?.track as { mediaStreamTrack?: MediaStreamTrack } | undefined)?.mediaStreamTrack;
      if (localAudio) {
        sources.push(audioContext.createMediaStreamSource(new MediaStream([localAudio])));
      }
      for (const p of room.remoteParticipants.values()) {
        const pub = p.getTrackPublication(Track.Source.Microphone);
        const remoteAudio = (pub?.track as { mediaStreamTrack?: MediaStreamTrack } | undefined)?.mediaStreamTrack;
        if (remoteAudio) {
          sources.push(audioContext.createMediaStreamSource(new MediaStream([remoteAudio])));
        }
      }
      sources.forEach((source) => source.connect(destination));
      try {
        // resume() can hang in automation contexts — never block on it.
        await Promise.race([
          audioContext.resume(),
          new Promise((resolve) => window.setTimeout(resolve, 1000)),
        ]);
      } catch {
        // Autoplay policy: continue without audio.
      }

      // Video: composite participant tiles onto a canvas (5 fps slideshow —
      // honest recording of shared context, not a full-motion production).
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const videoElements = new Map<string, HTMLVideoElement>();
      const attach = (identity: string, source: Track.Source) => {
        let pub;
        if (identity === room.localParticipant.identity) {
          pub = room.localParticipant.getTrackPublication(source);
        } else {
          pub = room.remoteParticipants.get(identity)?.getTrackPublication(source);
        }
        const track = pub?.track as { attach?: (el: HTMLVideoElement) => HTMLVideoElement } | undefined;
        if (track?.attach) {
          const element = document.createElement("video");
          element.muted = true;
          track.attach(element);
          videoElements.set(identity, element);
        }
      };
      attach(room.localParticipant.identity, Track.Source.Camera);
      for (const p of room.remoteParticipants.values()) attach(p.identity, Track.Source.Camera);

      const bundle: RecorderBundle = {
        recorder: null as unknown as MediaRecorder,
        chunks: [],
        audioContext,
        canvas,
        drawInterval: 0,
        videoElements,
        startedAt: Date.now(),
        mime: "",
      };

      const canvasStream = canvas.captureStream(5);
      // Only include the mixed audio track when at least one audio source
      // exists — a silent-but-live audio track stalls recording on some
      // browsers, and an audio-less recording is better than none.
      // An audio track from a suspended context produces no frames and can
      // stall MediaRecorder's muxer — include audio only when it truly runs.
      const hasAudio = sources.length > 0 && audioContext.state === "running";
      const mixed = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...(hasAudio ? destination.stream.getAudioTracks() : []),
      ]);
      if (!hasAudio) {
        await audioContext.close().catch(() => undefined);
      }
      const mime =
        typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
          ? "video/webm;codecs=vp8,opus"
          : "video/webm";
      bundle.mime = mime;
      const recorder = new MediaRecorder(mixed, { mimeType: mime, videoBitsPerSecond: 1_500_000 });
      bundle.recorder = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) bundle.chunks.push(event.data);
      };
      recorder.onstop = async () => {
        // Finalize + upload the REAL media file; only then is it a recording.
        const durationMs = Date.now() - bundle.startedAt;
        try {
          const mimeType = mime.split(";")[0] || "video/webm";
          const blob = new Blob(bundle.chunks, { type: mimeType });
          if (blob.size < 1024) {
            setRecordingError("Recording stopped too early — nothing was saved.");
            return;
          }
          setRecordingUploading(true);
          const form = new FormData();
          form.append("file", blob, "meeting-recording.webm");
          form.append("durationMs", String(durationMs));
          form.append("mimeType", mimeType);
          const response = await fetch(`/api/meetings/${meetingIdFromRoom(room)}/recordings`, {
            method: "POST",
            body: form,
          });
          const data = (await response.json().catch(() => null)) as { ok?: boolean; recording?: { id: string }; message?: string } | null;
          if (data?.ok && data.recording) {
            setLastRecordingId(data.recording.id);
          } else {
            setRecordingError(data?.message ?? "The recording couldn't be saved.");
          }
        } catch {
          setRecordingError("The recording couldn't be uploaded — check your connection.");
        } finally {
          setRecordingUploading(false);
          // Teardown only after finalization — closing the AudioContext any
          // earlier can abort the muxer before onstop/dataavailable finish.
          bundle.videoElements.forEach((element) => element.remove());
          bundle.videoElements.clear();
          await bundle.audioContext.close().catch(() => undefined);
        }
      };
      recorder.onerror = () => {
        setRecordingError("Recording stopped unexpectedly — the browser reported a recorder error.");
      };
      recorder.start(2000);
      bundle.drawInterval = window.setInterval(() => drawFrame(bundle), 200);
      drawFrame(bundle);
      recorderRef.current = bundle;
      setRecording(true);
      // Tell every participant the meeting is being recorded (indicator).
      sendOverDataChannel({ kind: "moderation", payload: { type: "recording-started", message: "The host started recording this meeting." } });
    } catch (error) {
      setRecordingError(
        error instanceof Error ? `Recording couldn't start: ${error.message}` : "Recording couldn't start on this browser.",
      );
    }
  }, [drawFrame, sendOverDataChannel]);

  const stopRecording = React.useCallback(() => {
    const bundle = recorderRef.current;
    if (!bundle) return;
    window.clearInterval(bundle.drawInterval);
    if (bundle.recorder.state !== "inactive") bundle.recorder.stop();
    recorderRef.current = null;
    setRecording(false);
    sendOverDataChannel({ kind: "moderation", payload: { type: "recording-stopped" } });
  }, [sendOverDataChannel]);

  // Safety: flush the recording when the local session ends for good.
  // "reconnecting" deliberately does NOT stop it — a brief network drop
  // shouldn't discard an in-progress recording.
  React.useEffect(() => {
    if (["disconnected", "failed", "ended", "kicked"].includes(status) && recorderRef.current) {
      stopRecording();
    }
  }, [status, stopRecording]);

  return {
    // state
    status,
    disconnectReason,
    participants,
    activeSpeakerId,
    chat,
    unreadChatCount,
    reactions,
    handRaisedIds,
    cameraError,
    micError,
    screenError,
    moderationNotice,
    localTracksReady,
    recording,
    remoteRecording,
    recordingError,
    recordingUploading,
    lastRecordingId,
    // actions
    connect,
    toggleMic,
    toggleCamera,
    toggleScreenShare,
    switchDevice,
    sendChat,
    sendReaction,
    toggleHand,
    leave,
    attachVideo,
    detachAll,
    startRecording,
    stopRecording,
    setUnreadChatCount,
    dismissModerationNotice: () => setModerationNotice(null),
    // raw room for advanced UI (device lists)
    roomRef,
  };
}

function meetingIdFromRoom(room: Room): string {
  // providerRoomId is mtg_<meetingRecordId> — the room name on this Room.
  const name = room.name ?? "";
  return name.startsWith("mtg_") ? name.slice(4) : name;
}

export { Track, ConnectionState, ConnectionQuality };
export type { Room, RemoteParticipant, RemoteVideoTrack };
