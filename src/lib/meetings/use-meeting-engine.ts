"use client";

/**
 * The live connection to a meeting: one LiveKit room, and everything the
 * screen needs to know about it.
 *
 * Browsers can't send data into the room. Chat, reactions, raised hands and
 * host actions go through our own endpoints, and only messages that come
 * from the server are read here, so nobody can speak in another's name.
 */

import * as React from "react";
import {
  ConnectionQuality,
  DisconnectReason,
  type LocalTrack,
  type Participant,
  type RemoteParticipant,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  ScreenSharePresets,
  Track,
  VideoPresets,
} from "livekit-client";
import type { LiveControls } from "@/lib/live/controls";
import { chosenDevices, listDevices, rememberDevice, watchDevices, type ChosenDevices, type DeviceKind, type DeviceOffer } from "@/lib/live/devices";
import { watchFrozenVideo } from "@/lib/live/frozen-video";
import { followOwnMedia } from "@/lib/live/own-media";
import { nextSpeaker } from "@/lib/meetings/stage-layout";
import { MeetingRecorder } from "@/lib/meetings/recorder";
import { HAND_ATTRIBUTE, type ChatMessageView, type RoomSignal } from "@/lib/meetings/signals";

export interface MeetingJoinInfo {
  token: string;
  wsUrl: string;
  meetingId: string;
  title: string;
  hostName: string;
  startedAtMs: number;
  participant: { id: string; identity: string; name: string; role: string };
}

export interface EngineParticipant {
  id: string;
  identity: string;
  name: string;
  role: string;
  isLocal: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenEnabled: boolean;
  speaking: boolean;
  /** When the hand went up, for the order of the queue. */
  handRaisedAt: number | null;
  connectionQuality: ConnectionQuality;
  camera: Track | null;
  screen: Track | null;
}

export interface ChatMessage extends ChatMessageView {
  mine: boolean;
  delivery: "sent" | "sending" | "failed";
}

export interface FloatingReaction {
  id: string;
  emoji: string;
  name: string;
  at: number;
}

export interface RoomNotice {
  id: number;
  text: string;
  /** The host can ask, only the person can switch their microphone on. */
  action?: "unmute";
}

export type EngineStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "failed"
  | "ended"
  | "kicked"
  /** The same person joined from another window. */
  | "replaced";

/** What is switched on when joining. Which devices is remembered on this computer. */
export interface MediaChoice {
  camera: boolean;
  mic: boolean;
}

/** Somebody came, went, or started to present. Shown briefly, and read out. */
export interface RoomNews {
  id: number;
  text: string;
}

/** What somebody is saying, as text. */
export interface CaptionLine {
  id: string;
  identity: string;
  name: string;
  text: string;
  final: boolean;
  at: number;
}

export type ShareKind = "detail" | "motion";

/** A fresh seat after a lost connection, or why there is none. */
export type SeatResult = { join: MeetingJoinInfo } | { denied: "ended" | "removed" | "other"; message: string } | null;

const REACTION_MS = 4000;
const NEWS_MS = 4500;
const CAPTION_MS = 7000;
/** Without a network, how long the place is kept before giving up. */
const OFFLINE_MS = 120_000;
const RETRY_MS = [500, 1500, 3000, 6000, 10_000, 15_000, 20_000];
/** livekit TrackSource.SCREEN_SHARE */
const SCREEN_SOURCE = 3;

const isDenied = (error: unknown) => error instanceof Error && error.name === "NotAllowedError";

function metadataOf(participant: Participant): { role?: string; participantId?: string; userId?: string } {
  try {
    return participant.metadata ? (JSON.parse(participant.metadata) as { role?: string; participantId?: string; userId?: string }) : {};
  } catch {
    return {};
  }
}

export function describe(participant: Participant): EngineParticipant {
  const { role = "participant", participantId, userId } = metadataOf(participant);
  const track = (source: Track.Source) => {
    const publication = participant.getTrackPublication(source);
    return publication && !publication.isMuted ? (publication.track ?? null) : null;
  };
  const mic = participant.getTrackPublication(Track.Source.Microphone);
  const camera = track(Track.Source.Camera);
  const screen = track(Track.Source.ScreenShare);
  const hand = Number(participant.attributes[HAND_ATTRIBUTE] || 0);
  return {
    // Meetings know people by their place in the meeting, calls by their account.
    id: participantId ?? userId ?? participant.identity.replace(/^p_/, ""),
    identity: participant.identity,
    name: participant.name || "Guest",
    role,
    isLocal: participant.isLocal,
    audioEnabled: Boolean(mic && !mic.isMuted),
    videoEnabled: camera !== null,
    screenEnabled: screen !== null,
    speaking: participant.isSpeaking,
    handRaisedAt: hand > 0 ? hand : null,
    connectionQuality: participant.connectionQuality,
    camera,
    screen,
  };
}

export interface RoomSound {
  key: string;
  track: Track;
}

/** Is this the very page that is being captured? Chrome can tell; elsewhere the answer is no. */
function capturesThisTab(track: MediaStreamTrack): boolean {
  const handle = (track as MediaStreamTrack & { getCaptureHandle?: () => { handle?: string } | null }).getCaptureHandle?.();
  return handle?.handle === TAB;
}
const TAB = typeof crypto === "undefined" || !("randomUUID" in crypto) ? "tab" : crypto.randomUUID();
function nameThisTab(): void {
  const media = navigator.mediaDevices as (MediaDevices & { setCaptureHandleConfig?: (config: { handle: string; exposeOrigin: boolean; permittedOrigins: string[] }) => void }) | undefined;
  try {
    media?.setCaptureHandleConfig?.({ handle: TAB, exposeOrigin: false, permittedOrigins: [window.location.origin] });
  } catch {
    // Then sharing this tab isn't recognised, and there is simply no preview problem to avoid.
  }
}

/** Showing somebody their own whole screen, or this page, would repeat it endlessly. */
export function canPreviewOwnScreen(track: Track | null): boolean {
  const media = track?.mediaStreamTrack;
  if (!media) return false;
  const surface = (media.getSettings() as MediaTrackSettings & { displaySurface?: string }).displaySurface;
  return surface === "window" || (surface === "browser" && !capturesThisTab(media));
}

export function useMeetingEngine(requestSeat: () => Promise<SeatResult>, onLeavingPage?: (media: MediaChoice) => void) {
  const roomRef = React.useRef<Room | null>(null);
  const joinRef = React.useRef<MeetingJoinInfo | null>(null);
  const mediaRef = React.useRef<MediaChoice>({ camera: false, mic: false });
  const seatRef = React.useRef(requestSeat);
  const retryRef = React.useRef<{ timer: number | null; attempt: number }>({ timer: null, attempt: 0 });
  const chatRef = React.useRef<ChatMessage[]>([]);
  const chatVisibleRef = React.useRef(false);
  const leavingPageRef = React.useRef(onLeavingPage);
  const savingRef = React.useRef(false);
  const waitingRef = React.useRef<(() => void) | null>(null);
  /** Before this, everyone who is there already would be announced. */
  const quietUntilRef = React.useRef(0);

  const [status, setStatus] = React.useState<EngineStatus>("idle");
  const [failure, setFailure] = React.useState<string | null>(null);
  const [join, setJoin] = React.useState<MeetingJoinInfo | null>(null);
  const [participants, setParticipants] = React.useState<EngineParticipant[]>([]);
  const [sounds, setSounds] = React.useState<RoomSound[]>([]);
  const [activeSpeakerId, setActiveSpeakerId] = React.useState<string | null>(null);
  const [canShareScreen, setCanShareScreen] = React.useState(false);
  const [soundBlocked, setSoundBlocked] = React.useState(false);
  const [chat, setChat] = React.useState<ChatMessage[]>([]);
  const [canChat, setCanChat] = React.useState(true);
  const [unreadChatCount, setUnreadChatCount] = React.useState(0);
  const [reactions, setReactions] = React.useState<FloatingReaction[]>([]);
  const [errors, setErrors] = React.useState<{ mic?: string; camera?: string; screen?: string; recording?: string }>({});
  const [notice, setNotice] = React.useState<RoomNotice | null>(null);
  const [recordedBy, setRecordedBy] = React.useState<string | null>(null);
  /** Changes when the waiting room or the rules of the room did. */
  const [hostTick, setHostTick] = React.useState(0);
  const [news, setNews] = React.useState<RoomNews[]>([]);
  const [captions, setCaptions] = React.useState<CaptionLine[]>([]);
  /** Who keeps a transcript of this meeting, while somebody does. */
  const [transcribedBy, setTranscribedBy] = React.useState<string | null>(null);
  const [devices, setDevices] = React.useState<ChosenDevices>({});
  const [offer, setOffer] = React.useState<DeviceOffer | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [microphone, setMicrophone] = React.useState<MediaStreamTrack | null>(null);
  const [busy, setBusy] = React.useState<{ mic?: boolean; camera?: boolean; screen?: boolean }>({});

  React.useEffect(() => {
    seatRef.current = requestSeat;
    leavingPageRef.current = onLeavingPage;
  }, [onLeavingPage, requestSeat]);

  const fail = React.useCallback((key: keyof typeof errors, message?: string) => {
    setErrors((current) => ({ ...current, [key]: message }));
  }, []);
  const tell = React.useCallback((text: string, action?: RoomNotice["action"]) => setNotice({ id: Date.now(), text, action }), []);

  const announce = React.useCallback((text: string) => {
    if (Date.now() < quietUntilRef.current) return;
    setNews((current) => [...current.slice(-2), { id: Date.now() + Math.random(), text }]);
  }, []);

  /* ── What the room looks like now ─────────────────────────────────────── */

  const refresh = React.useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const { localParticipant } = room;
    setParticipants([localParticipant, ...room.remoteParticipants.values()].map(describe));
    setSounds(
      [...room.remoteParticipants.values()].flatMap((person: RemoteParticipant) =>
        [...person.audioTrackPublications.values()].flatMap((publication) =>
          publication.track ? [{ key: `${person.identity}:${publication.trackSid}`, track: publication.track }] : [],
        ),
      ),
    );
    setMicrophone((localParticipant.getTrackPublication(Track.Source.Microphone)?.track as LocalTrack | undefined)?.mediaStreamTrack ?? null);
    const rights = localParticipant.permissions;
    const sources = (rights?.canPublishSources ?? []) as number[];
    setCanShareScreen(Boolean(rights?.canPublish) && (sources.length === 0 || sources.includes(SCREEN_SOURCE)));
  }, []);

  /** Without the others' cameras. A shared screen is what the meeting is about, so it stays. */
  const applySaving = React.useCallback((publication: RemoteTrackPublication) => {
    if (publication.source === Track.Source.Camera) publication.setSubscribed(!savingRef.current);
  }, []);

  /* ── Chat ─────────────────────────────────────────────────────────────── */

  const mergeChat = React.useCallback((incoming: ChatMessageView[], live: boolean) => {
    const mine = joinRef.current?.participant.id;
    const byId = new Map(chatRef.current.map((message) => [message.id, message]));
    let unread = 0;
    for (const message of incoming) {
      if (byId.has(message.id)) continue;
      const own = message.participant.id === mine;
      if (own && message.clientId) byId.delete(message.clientId);
      byId.set(message.id, { ...message, mine: own, delivery: "sent" });
      if (live && !own && !chatVisibleRef.current) unread += 1;
    }
    // Messages still on their way have no number yet and stay last.
    chatRef.current = [...byId.values()].sort((a, b) => a.seq - b.seq);
    setChat(chatRef.current);
    if (unread > 0) setUnreadChatCount((count) => count + unread);
  }, []);

  const loadChat = React.useCallback(
    async (missed: boolean) => {
      const id = joinRef.current?.meetingId;
      if (!id) return;
      const last = Math.max(0, ...chatRef.current.filter((message) => message.delivery === "sent").map((message) => message.seq));
      const response = await fetch(`/api/meetings/${id}/chat${missed && last > 0 ? `?afterSeq=${last}` : ""}`, { cache: "no-store" }).catch(() => null);
      const data = (await response?.json().catch(() => null)) as { ok?: boolean; messages?: ChatMessageView[]; canWrite?: boolean } | null;
      if (!data?.ok || !data.messages) return;
      setCanChat(data.canWrite ?? true);
      mergeChat(data.messages, missed);
    },
    [mergeChat],
  );

  const deliver = React.useCallback(
    async (clientId: string, body: string, documentId?: string) => {
      const id = joinRef.current?.meetingId;
      const response = await fetch(`/api/meetings/${id}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, clientId, documentId }),
      }).catch(() => null);
      const data = (await response?.json().catch(() => null)) as { ok?: boolean; code?: string; message?: ChatMessageView | string } | null;
      if (data?.ok && typeof data.message === "object") return mergeChat([data.message], false);
      if (data?.code === "forbidden") setCanChat(false);
      if (typeof data?.message === "string") tell(data.message);
      chatRef.current = chatRef.current.map((message) => (message.id === clientId ? { ...message, delivery: "failed" as const } : message));
      setChat(chatRef.current);
    },
    [mergeChat, tell],
  );

  const sendChat = React.useCallback(
    (text: string, document?: ChatMessageView["document"]) => {
      const me = joinRef.current?.participant;
      const body = text.trim().slice(0, 1000) || document?.name;
      if (!me || !body) return;
      const clientId = `c_${crypto.randomUUID()}`;
      chatRef.current = [
        ...chatRef.current,
        {
          id: clientId,
          clientId,
          body,
          seq: Number.MAX_SAFE_INTEGER,
          createdAt: new Date().toISOString(),
          participant: { id: me.id, name: me.name, role: me.role },
          document,
          mine: true,
          delivery: "sending",
        },
      ];
      setChat(chatRef.current);
      void deliver(clientId, body, document?.id);
    },
    [deliver],
  );

  const retryChat = React.useCallback(
    (clientId: string) => {
      const message = chatRef.current.find((item) => item.id === clientId);
      if (!message) return;
      chatRef.current = chatRef.current.map((item) => (item.id === clientId ? { ...item, delivery: "sending" as const } : item));
      setChat(chatRef.current);
      void deliver(clientId, message.body, message.document?.id);
    },
    [deliver],
  );

  const setChatVisible = React.useCallback((visible: boolean) => {
    chatVisibleRef.current = visible;
    if (visible) setUnreadChatCount(0);
  }, []);

  /* ── Messages from the server ─────────────────────────────────────────── */

  const handleSignal = React.useCallback(
    (signal: RoomSignal) => {
      switch (signal.kind) {
        case "chat":
          return mergeChat([signal.message], true);
        case "reaction":
          return setReactions((current) => [...current.slice(-40), { id: signal.id, emoji: signal.emoji, name: signal.name, at: Date.now() }]);
        case "muted":
          return tell(`${signal.by} muted your microphone.`);
        case "ask-unmute":
          return tell(`${signal.by} asks you to unmute.`, "unmute");
        case "recording":
          setRecordedBy(signal.active ? signal.by : null);
          return tell(signal.active ? `${signal.by} started recording this meeting.` : "The recording stopped.");
        case "share-stopped":
          return tell(`${signal.by} stopped your screen share.`);
        case "transcript":
          setTranscribedBy(signal.active ? signal.by : null);
          if (!signal.active) setCaptions([]);
          return tell(signal.active ? `${signal.by} started a transcript of this meeting.` : "The transcript stopped.");
        case "caption":
          return setCaptions((current) => [
            ...current.filter((line) => line.id !== signal.id && Date.now() - line.at < CAPTION_MS).slice(-3),
            { id: signal.id, identity: signal.from, name: signal.name, text: signal.text, final: signal.final, at: Date.now() },
          ]);
        case "waiting":
          return setHostTick((tick) => tick + 1);
        case "policy":
          setHostTick((tick) => tick + 1);
          return void loadChat(true);
      }
    },
    [loadChat, mergeChat, tell],
  );

  /* ── Recording (hosts) ────────────────────────────────────────────────── */

  const recorderRef = React.useRef<{ recorder: MeetingRecorder; id: string; meetingId: string } | null>(null);
  const savedRef = React.useRef<{ form: FormData; meetingId: string } | null>(null);
  const [recording, setRecording] = React.useState<"off" | "starting" | "on" | "saving" | "unsaved">("off");

  const recordingCall = React.useCallback(async (meetingId: string, body: BodyInit | Record<string, unknown>) => {
    const form = body instanceof FormData;
    const response = await fetch(`/api/meetings/${meetingId}/recordings`, {
      method: "POST",
      ...(form ? {} : { headers: { "Content-Type": "application/json" } }),
      body: form ? body : JSON.stringify(body),
    }).catch(() => null);
    return (await response?.json().catch(() => null)) as { ok?: boolean; recordingId?: string; message?: string } | null;
  }, []);

  const uploadRecording = React.useCallback(async () => {
    const saved = savedRef.current;
    if (!saved) return;
    setRecording("saving");
    fail("recording");
    const data = await recordingCall(saved.meetingId, saved.form);
    if (data?.ok) {
      savedRef.current = null;
      setRecording("off");
      return tell("The recording is saved in the meeting's workspace.");
    }
    setRecording("unsaved");
    fail("recording", data?.message ?? "The recording couldn't be uploaded. Check your connection and try again.");
  }, [fail, recordingCall, tell]);

  const stopRecording = React.useCallback(async () => {
    const running = recorderRef.current;
    if (!running) return;
    recorderRef.current = null;
    setRecording("saving");
    const [result] = await Promise.all([running.recorder.stop(), recordingCall(running.meetingId, { action: "stop", recordingId: running.id })]);
    if (result.blob.size < 1024) {
      await recordingCall(running.meetingId, { action: "discard", recordingId: running.id, reason: "empty" });
      setRecording("off");
      return fail("recording", "The recording was empty, so nothing was saved.");
    }
    const form = new FormData();
    form.append("file", result.blob, "recording.webm");
    form.append("recordingId", running.id);
    form.append("durationMs", String(result.durationMs));
    savedRef.current = { form, meetingId: running.meetingId };
    await uploadRecording();
  }, [fail, recordingCall, uploadRecording]);

  const startRecording = React.useCallback(async () => {
    const room = roomRef.current;
    const current = joinRef.current;
    if (!room || !current || recorderRef.current) return;
    fail("recording");
    if (!MeetingRecorder.supported()) return fail("recording", "This browser can't record. Use Chrome, Edge or Firefox.");
    setRecording("starting");
    // The server first: it tells everyone before anything is captured.
    const started = await recordingCall(current.meetingId, { action: "start" });
    if (!started?.ok || !started.recordingId) {
      setRecording("off");
      return fail("recording", started?.message ?? "Recording couldn't start. Check your connection.");
    }
    const recorder = new MeetingRecorder(room, current.title, () => void stopRecording());
    try {
      await recorder.start();
      recorderRef.current = { recorder, id: started.recordingId, meetingId: current.meetingId };
      setRecording("on");
    } catch (error) {
      recorder.dispose();
      const reason = error instanceof Error ? error.message : "unknown";
      await recordingCall(current.meetingId, { action: "discard", recordingId: started.recordingId, reason });
      setRecording("off");
      fail("recording", `Recording couldn't start. ${reason}`);
    }
  }, [fail, recordingCall, stopRecording]);

  // Closing the page now would lose the file.
  React.useEffect(() => {
    if (recording === "off") return;
    const hold = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", hold);
    return () => window.removeEventListener("beforeunload", hold);
  }, [recording]);

  /* ── Connecting ───────────────────────────────────────────────────────── */

  const closeRoom = React.useCallback(() => {
    const room = roomRef.current;
    roomRef.current = null;
    if (!room) return;
    room.removeAllListeners();
    void room.disconnect();
  }, []);

  const finish = React.useCallback(
    (next: EngineStatus, message: string | null = null) => {
      if (retryRef.current.timer) window.clearTimeout(retryRef.current.timer);
      retryRef.current = { timer: null, attempt: 0 };
      waitingRef.current?.();
      void stopRecording();
      closeRoom();
      setParticipants([]);
      setSounds([]);
      setReactions([]);
      setNews([]);
      setCaptions([]);
      setMicrophone(null);
      setTranscribedBy(null);
      setRecordedBy(null);
      setFailure(message);
      setStatus(next);
    },
    [closeRoom, stopRecording],
  );

  const openRef = React.useRef<(info: MeetingJoinInfo) => Promise<void>>(async () => undefined);
  const comeBackRef = React.useRef<() => void>(() => undefined);

  /** Comes back with a fresh token: the old one may have run out. */
  const comeBack = React.useCallback(() => {
    if (retryRef.current.timer || waitingRef.current) return;
    setStatus("reconnecting");
    if (navigator.onLine === false) {
      // Tries are wasted without a network. The browser says when it is back.
      const back = () => {
        waitingRef.current?.();
        retryRef.current.attempt = 0;
        comeBackRef.current();
      };
      const tooLong = window.setTimeout(() => finish("failed", "The connection was lost and couldn't be restored."), OFFLINE_MS);
      window.addEventListener("online", back, { once: true });
      waitingRef.current = () => {
        window.clearTimeout(tooLong);
        window.removeEventListener("online", back);
        waitingRef.current = null;
      };
      return;
    }
    const { attempt } = retryRef.current;
    if (attempt >= RETRY_MS.length) return finish("failed", "The connection was lost and couldn't be restored.");
    retryRef.current = {
      attempt: attempt + 1,
      timer: window.setTimeout(async () => {
        retryRef.current.timer = null;
        const seat = await seatRef.current().catch(() => null);
        // Left, or already ended, while waiting for the answer.
        if (!joinRef.current) return;
        if (seat && "denied" in seat) {
          return finish(seat.denied === "ended" ? "ended" : seat.denied === "removed" ? "kicked" : "failed", seat.message);
        }
        if (!seat) return comeBackRef.current();
        await openRef.current(seat.join).catch(() => comeBackRef.current());
      }, RETRY_MS[attempt]),
    };
  }, [finish]);

  const open = React.useCallback(
    async (info: MeetingJoinInfo) => {
      closeRoom();
      const media = mediaRef.current;
      const chosen = chosenDevices();
      setDevices(chosen);
      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        // We say goodbye ourselves: somebody who decides to stay on the page must not lose the meeting.
        disconnectOnPageLeave: false,
        audioCaptureDefaults: { deviceId: chosen.audioinput, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        videoCaptureDefaults: { deviceId: chosen.videoinput, resolution: VideoPresets.h720.resolution },
        audioOutput: chosen.audiooutput ? { deviceId: chosen.audiooutput } : undefined,
        publishDefaults: { videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360], dtx: true, red: true },
      });
      roomRef.current = room;
      joinRef.current = info;
      setJoin(info);

      room.on(RoomEvent.DataReceived, (payload, sender) => {
        if (sender) return; // Only the server speaks here.
        try {
          handleSignal(JSON.parse(new TextDecoder().decode(payload)) as RoomSignal);
        } catch {
          // Not one of ours.
        }
      });
      for (const event of REFRESH_ON) room.on(event, refresh);
      room.on(RoomEvent.TrackPublished, applySaving);
      followOwnMedia(room, (own) => {
        mediaRef.current = { ...mediaRef.current, ...own };
      });
      const stage = { speaker: null as string | null, since: 0, timer: 0 };
      room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        refresh();
        // The last speaker keeps the stage during a pause, and a cough doesn't take it away.
        const others = speakers.filter((speaker) => !speaker.isLocal).map((speaker) => speaker.identity);
        if (stage.speaker && others.includes(stage.speaker)) return;
        const candidate = others[0] ?? null;
        const look = () => {
          if (candidate && candidate !== stage.speaker && !room.remoteParticipants.get(candidate)?.isSpeaking) return;
          const next = nextSpeaker(stage.speaker, candidate, stage.since, Date.now());
          if (next === stage.speaker) return;
          stage.speaker = next;
          stage.since = Date.now();
          setActiveSpeakerId(next);
        };
        look();
        window.clearTimeout(stage.timer);
        if (candidate && candidate !== stage.speaker) stage.timer = window.setTimeout(look, 1_300);
      });
      const nameOf = (person: Participant) => person.name || "Guest";
      room.on(RoomEvent.ParticipantConnected, (person) => announce(`${nameOf(person)} joined`));
      room.on(RoomEvent.ParticipantDisconnected, (person) => announce(`${nameOf(person)} left`));
      room.on(RoomEvent.TrackPublished, (publication, person) => {
        if (publication.source === Track.Source.ScreenShare) announce(`${nameOf(person)} is sharing their screen`);
      });
      room.on(RoomEvent.AudioPlaybackStatusChanged, () => setSoundBlocked(!room.canPlaybackAudio));
      room.on(RoomEvent.LocalTrackUnpublished, (publication) => {
        // Stopped with the browser's own "Stop sharing" bar.
        if (publication.source === Track.Source.ScreenShare) fail("screen");
      });
      room.on(RoomEvent.MediaDevicesError, (error) => {
        fail(isDenied(error) ? "mic" : "camera", isDenied(error) ? "The browser blocked a device. Allow it in the address bar." : "A camera or microphone stopped working.");
      });
      room.on(RoomEvent.Reconnecting, () => setStatus("reconnecting"));
      room.on(RoomEvent.SignalReconnecting, () => setStatus("reconnecting"));
      room.on(RoomEvent.Reconnected, () => {
        setStatus("connected");
        refresh();
        void loadChat(true);
      });
      room.on(RoomEvent.Disconnected, (reason) => {
        if (roomRef.current !== room) return;
        if (reason === DisconnectReason.CLIENT_INITIATED) return;
        if (reason === DisconnectReason.PARTICIPANT_REMOVED) return finish("kicked");
        if (reason === DisconnectReason.ROOM_DELETED) return finish("ended");
        if (reason === DisconnectReason.DUPLICATE_IDENTITY) return finish("replaced");
        // What was on before the connection broke comes back on, and nothing else (mediaRef).
        comeBack();
      });

      await room.connect(info.wsUrl, info.token);
      if (roomRef.current !== room) return;
      retryRef.current = { timer: null, attempt: 0 };
      quietUntilRef.current = Date.now() + 2_000;
      if (savingRef.current) for (const person of room.remoteParticipants.values()) person.trackPublications.forEach((publication) => applySaving(publication as RemoteTrackPublication));
      recorderRef.current?.recorder.follow(room);
      setStatus("connected");
      setSoundBlocked(!room.canPlaybackAudio);
      refresh();
      void loadChat(false);
      void fetch(`/api/meetings/${info.meetingId}/state`, { cache: "no-store" })
        .then((response) => response.json())
        .then((data: { recording?: boolean; transcript?: boolean }) => {
          setRecordedBy((current) => (data.recording ? (current ?? "The host") : null));
          setTranscribedBy((current) => (data.transcript ? (current ?? "The host") : null));
        })
        .catch(() => undefined);

      const { localParticipant } = room;
      await Promise.all([
        media.mic
          ? localParticipant.setMicrophoneEnabled(true).catch((error: unknown) => {
              fail("mic", isDenied(error) ? "Your microphone is blocked. Allow it in the address bar to be heard." : "No microphone was found. You can still listen.");
            })
          : null,
        media.camera
          ? localParticipant.setCameraEnabled(true).catch((error: unknown) => {
              fail("camera", isDenied(error) ? "Your camera is blocked. Allow it in the address bar to be seen." : "Your camera couldn't start. Another app may be using it.");
            })
          : null,
      ]);
      refresh();
    },
    [announce, applySaving, closeRoom, comeBack, fail, finish, handleSignal, loadChat, refresh],
  );
  React.useEffect(() => {
    openRef.current = open;
    comeBackRef.current = comeBack;
  }, [comeBack, open]);

  const connect = React.useCallback(
    async (info: MeetingJoinInfo, media: MediaChoice) => {
      mediaRef.current = { ...media };
      retryRef.current = { timer: null, attempt: 0 };
      setErrors({});
      setNotice(null);
      setFailure(null);
      setStatus("connecting");
      try {
        await open(info);
      } catch (error) {
        console.error("[meeting] connect failed", error);
        joinRef.current = info;
        comeBack();
      }
    },
    [comeBack, open],
  );

  /** Tells the server at once, so nobody stands in the room as a ghost. */
  const sayGoodbye = React.useCallback(() => {
    const id = joinRef.current?.meetingId;
    if (id) navigator.sendBeacon(`/api/meetings/${id}/state`, roomRef.current?.localParticipant.sid ?? "");
  }, []);

  const leave = React.useCallback(async () => {
    sayGoodbye();
    joinRef.current = null;
    finish("disconnected");
  }, [finish, sayGoodbye]);

  /** Ends it for everyone. Returns why not, if it didn't work. */
  const endForEveryone = React.useCallback(async (): Promise<string | null> => {
    const id = joinRef.current?.meetingId;
    if (!id) return null;
    // Stop first, so the file still belongs to a running meeting.
    if (recorderRef.current) void stopRecording();
    const response = await fetch(`/api/meetings/${id}/host`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "end" }),
    }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
    if (!data?.ok) return data?.message ?? "The meeting couldn't be ended. Check your connection.";
    joinRef.current = null;
    finish("ended");
    return null;
  }, [finish, stopRecording]);

  React.useEffect(() => {
    const hide = () => {
      const local = roomRef.current?.localParticipant;
      if (!joinRef.current) return;
      leavingPageRef.current?.(roomRef.current?.state === "connected" && local ? { mic: local.isMicrophoneEnabled, camera: local.isCameraEnabled } : { ...mediaRef.current });
      sayGoodbye();
      void roomRef.current?.disconnect();
    };
    // "Back" may show this very page again, with its connection gone.
    const show = (event: PageTransitionEvent) => event.persisted && joinRef.current && comeBackRef.current();
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    const stopRepairs = watchFrozenVideo(() => roomRef.current);
    const stopWatching = watchDevices(() => roomRef.current, {
      lost: (label) => {
        tell(`${label} was disconnected. The meeting goes on with your computer's default device.`);
        refresh();
      },
      offer: setOffer,
    });
    nameThisTab();
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      stopWatching();
      stopRepairs();
      if (retryRef.current.timer) window.clearTimeout(retryRef.current.timer);
      waitingRef.current?.();
      // Taken away without leaving, for example by signing out.
      if (roomRef.current && joinRef.current) sayGoodbye();
      recorderRef.current?.recorder.dispose();
      closeRoom();
    };
  }, [closeRoom, refresh, sayGoodbye, tell]);

  // Reactions float away.
  React.useEffect(() => {
    if (reactions.length === 0) return;
    const timer = window.setTimeout(() => setReactions((current) => current.filter((item) => Date.now() - item.at < REACTION_MS)), 1000);
    return () => window.clearTimeout(timer);
  }, [reactions]);

  // So do captions and news.
  React.useEffect(() => {
    if (captions.length === 0 && news.length === 0) return;
    const timer = window.setTimeout(() => {
      setCaptions((current) => current.filter((line) => Date.now() - line.at < CAPTION_MS));
      setNews((current) => current.filter((item) => Date.now() - item.id < NEWS_MS));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [captions, news]);

  /* ── Own devices ──────────────────────────────────────────────────────── */

  /** Switches one thing, shows that it is happening, and says why if it didn't. */
  const change = React.useCallback(
    async (what: "mic" | "camera" | "screen", run: (room: Room) => Promise<unknown>, explain: (denied: boolean) => string | undefined) => {
      const room = roomRef.current;
      if (!room) return;
      setBusy((current) => ({ ...current, [what]: true }));
      try {
        await run(room);
        fail(what);
      } catch (error) {
        fail(what, explain(isDenied(error)));
      }
      setBusy((current) => ({ ...current, [what]: false }));
      refresh();
    },
    [fail, refresh],
  );

  const setMic = React.useCallback(
    (on: boolean) =>
      change(
        "mic",
        async ({ localParticipant }) => {
          await localParticipant.setMicrophoneEnabled(on);
          mediaRef.current.mic = on;
        },
        (denied) => (denied ? "Your microphone is blocked. Allow it in the address bar." : "Your microphone couldn't be switched. It may be unplugged."),
      ),
    [change],
  );
  const toggleMic = React.useCallback(async () => {
    const local = roomRef.current?.localParticipant;
    if (local) await setMic(!local.isMicrophoneEnabled);
  }, [setMic]);

  const toggleCamera = React.useCallback(
    () =>
      change(
        "camera",
        async ({ localParticipant }) => {
          const on = !localParticipant.isCameraEnabled;
          await localParticipant.setCameraEnabled(on);
          mediaRef.current.camera = on;
        },
        (denied) => (denied ? "Your camera is blocked. Allow it in the address bar." : "Your camera couldn't be switched. Another app may be using it."),
      ),
    [change],
  );

  /** `detail` keeps text sharp, `motion` keeps a film smooth. */
  const startShare = React.useCallback(
    (kind: ShareKind = "detail") =>
      change(
        "screen",
        async ({ localParticipant }) => {
          const preset = kind === "motion" ? ScreenSharePresets.h720fps30 : ScreenSharePresets.h1080fps15;
          await localParticipant.setScreenShareEnabled(
            true,
            { audio: true, contentHint: kind, resolution: preset.resolution, selfBrowserSurface: "include", surfaceSwitching: "include", systemAudio: "include" },
            { screenShareEncoding: preset.encoding },
          );
        },
        // Closing the picker is a choice, not an error.
        (denied) => (denied ? undefined : "Your screen couldn't be shared. Try again."),
      ),
    [change],
  );
  const stopShare = React.useCallback(() => change("screen", ({ localParticipant }) => localParticipant.setScreenShareEnabled(false), () => "Sharing couldn't be stopped. Try again."), [change]);
  const toggleScreenShare = React.useCallback(async () => {
    const local = roomRef.current?.localParticipant;
    if (local) await (local.isScreenShareEnabled ? stopShare() : startShare());
  }, [startShare, stopShare]);
  const toggle = React.useCallback((what: "mic" | "camera" | "screen") => ({ mic: toggleMic, camera: toggleCamera, screen: toggleScreenShare })[what](), [toggleCamera, toggleMic, toggleScreenShare]);

  const switchDevice = React.useCallback(
    async (kind: DeviceKind, deviceId: string) => {
      const key = kind === "videoinput" ? "camera" : "mic";
      try {
        await roomRef.current?.switchActiveDevice(kind, deviceId);
        setDevices(rememberDevice(kind, deviceId));
        fail(key);
      } catch {
        fail(key, "That device couldn't be used. It may be busy or unplugged.");
      }
      refresh();
    },
    [fail, refresh],
  );
  const takeOffer = React.useCallback(async () => {
    if (!offer) return;
    setOffer(null);
    for (const [kind, deviceId] of Object.entries(offer.devices)) await switchDevice(kind as DeviceKind, deviceId);
  }, [offer, switchDevice]);

  /** The other camera of a phone. */
  const flipCamera = React.useCallback(async () => {
    const cameras = (await listDevices()).filter((device) => device.kind === "videoinput" && device.deviceId);
    const now = roomRef.current?.getActiveDevice("videoinput");
    const next = cameras[(cameras.findIndex((device) => device.deviceId === now) + 1) % cameras.length];
    if (next) await switchDevice("videoinput", next.deviceId);
  }, [switchDevice]);

  const saveData = React.useCallback(
    (on: boolean) => {
      savingRef.current = on;
      setSaving(on);
      for (const person of roomRef.current?.remoteParticipants.values() ?? []) person.trackPublications.forEach((publication) => applySaving(publication as RemoteTrackPublication));
      refresh();
    },
    [applySaving, refresh],
  );

  const startSound = React.useCallback(async () => {
    await roomRef.current?.startAudio().catch(() => undefined);
    setSoundBlocked(!(roomRef.current?.canPlaybackAudio ?? true));
  }, []);

  /* ── Reactions and hands ──────────────────────────────────────────────── */

  const signal = React.useCallback(
    async (body: { kind: "reaction"; emoji: string } | { kind: "hand"; raised: boolean }) => {
      const id = joinRef.current?.meetingId;
      const response = await fetch(`/api/meetings/${id}/signal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).catch(() => null);
      if (!response?.ok) tell(response?.status === 429 ? "That was a lot at once. Wait a moment." : "That didn't reach the room. Try again.");
    },
    [tell],
  );
  const sendReaction = React.useCallback((emoji: string) => void signal({ kind: "reaction", emoji }), [signal]);
  const toggleHand = React.useCallback(() => {
    const local = roomRef.current?.localParticipant;
    if (local) void signal({ kind: "hand", raised: !local.attributes[HAND_ATTRIBUTE] });
  }, [signal]);

  const controls: LiveControls = {
    phase: status === "connected" ? "connected" : status === "reconnecting" ? "reconnecting" : status === "idle" || status === "connecting" ? "connecting" : "over",
    microphone,
    toggle,
    devices,
    pickDevice: switchDevice,
    problem: Object.values(errors).find(Boolean) ?? null,
    dismissProblem: React.useCallback(() => setErrors((current) => ({ recording: current.recording })), []),
    offer,
    takeOffer,
    dismissOffer: React.useCallback(() => setOffer(null), []),
    soundBlocked,
    startSound,
    saving,
    saveData,
  };

  return {
    /** What the shared buttons of calls and meetings use. */
    controls,
    busy,
    news,
    captions,
    transcribedBy,
    setMic,
    startShare,
    stopShare,
    flipCamera,
    status,
    failure,
    join,
    participants,
    sounds,
    activeSpeakerId,
    canShareScreen,
    soundBlocked,
    startSound,
    chat,
    canChat,
    unreadChatCount,
    setChatVisible,
    sendChat,
    retryChat,
    reactions,
    sendReaction,
    toggleHand,
    errors,
    notice,
    tell,
    dismissNotice: React.useCallback(() => setNotice(null), []),
    hostTick,
    recording,
    recordedBy,
    startRecording,
    stopRecording,
    uploadRecording,
    connect,
    leave,
    endForEveryone,
    toggleMic,
    toggleCamera,
    toggleScreenShare,
    switchDevice,
  };
}

export type MeetingEngine = ReturnType<typeof useMeetingEngine>;

export const REFRESH_ON = [
  RoomEvent.ParticipantConnected,
  RoomEvent.ParticipantDisconnected,
  RoomEvent.TrackPublished,
  RoomEvent.TrackUnpublished,
  RoomEvent.TrackSubscribed,
  RoomEvent.TrackUnsubscribed,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
  RoomEvent.LocalTrackPublished,
  RoomEvent.LocalTrackUnpublished,
  RoomEvent.ParticipantMetadataChanged,
  RoomEvent.ParticipantAttributesChanged,
  RoomEvent.ParticipantPermissionsChanged,
  RoomEvent.ConnectionQualityChanged,
] as const;
