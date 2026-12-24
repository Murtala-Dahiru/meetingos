"use client";

/** The media side of one call: joins the room, survives a lost connection, and reports what the screen needs. */

import * as React from "react";
import { DisconnectReason, type LocalTrack, type RemoteTrackPublication, Room, RoomEvent, Track, VideoPresets } from "livekit-client";
import { api, type ApiResult } from "@/lib/communicate/client";
import type { CallView } from "@/lib/communicate/model";
import { chosenDevices, listDevices, rememberDevice, watchDevices, type ChosenDevices, type DeviceKind, type DeviceOffer } from "@/lib/live/devices";
import { watchFrozenVideo } from "@/lib/live/frozen-video";
import { followOwnMedia } from "@/lib/live/own-media";
import { describe, REFRESH_ON, type EngineParticipant, type RoomSound } from "@/lib/meetings/use-meeting-engine";

export interface CallTicket {
  call: CallView;
  url: string;
  token: string;
  identity: string;
}
export type CallPhase = "connecting" | "connected" | "reconnecting" | "over";
export type CallEngine = ReturnType<typeof useCallEngine>;

const RETRY_MS = [500, 1500, 3000, 6000, 10_000, 15_000];
const blocked = (error: unknown) => error instanceof Error && error.name === "NotAllowedError";
export function useCallEngine(ticket: CallTicket, start: { mic: boolean; camera: boolean }, onOver: (reason: string | null) => void, onLeavingPage: (state: { mic: boolean; camera: boolean }) => void) {
  const room = React.useRef<Room | null>(null);
  const over = React.useRef(onOver);
  const leavingPage = React.useRef(onLeavingPage);
  const savingRef = React.useRef(false);
  const [phase, setPhase] = React.useState<CallPhase>("connecting");
  const [people, setPeople] = React.useState<EngineParticipant[]>([]);
  const [sounds, setSounds] = React.useState<RoomSound[]>([]);
  /** Who speaks, or spoke last. It changes only when somebody else takes over. */
  const [speaker, setSpeaker] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [soundBlocked, setSoundBlocked] = React.useState(false);
  const [devices, setDevices] = React.useState<ChosenDevices>(chosenDevices);
  const [offer, setOffer] = React.useState<DeviceOffer | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [microphone, setMicrophone] = React.useState<MediaStreamTrack | null>(null);
  React.useEffect(() => {
    over.current = onOver;
    leavingPage.current = onLeavingPage;
  }, [onLeavingPage, onOver]);

  const refresh = React.useCallback(() => {
    const current = room.current;
    if (!current) return;
    setPeople([current.localParticipant, ...current.remoteParticipants.values()].map(describe));
    setSounds([...current.remoteParticipants.values()].flatMap((person) => [...person.audioTrackPublications.values()].flatMap((publication) => (publication.track ? [{ key: `${person.identity}:${publication.trackSid}`, track: publication.track }] : []))));
    setMicrophone((current.localParticipant.getTrackPublication(Track.Source.Microphone)?.track as LocalTrack | undefined)?.mediaStreamTrack ?? null);
  }, []);

  /** Without the others' cameras. A shared screen is what the call is about, so it stays. */
  const applySaving = React.useCallback((publication: RemoteTrackPublication) => {
    if (publication.source === Track.Source.Camera) publication.setSubscribed(!savingRef.current);
  }, []);

  React.useEffect(() => {
    let gone = false;
    let timer = 0;
    let attempt = 0;
    let stopWaiting: (() => void) | null = null;
    // What was on before the connection broke comes back on, and nothing else.
    const wanted = { ...start };

    const finish = (reason: string | null) => {
      if (gone) return;
      gone = true;
      window.clearTimeout(timer);
      stopWaiting?.();
      setPhase("over");
      over.current(reason);
    };
    const rejoin = async () => {
      const next: ApiResult<CallTicket> = await api<CallTicket>("calls", { body: { do: "join", callId: ticket.call.id } });
      if (gone) return;
      if (next.ok) void enter(next.data).catch(again);
      else if (next.code === "network" || next.code === "unavailable" || next.code === "rate-limited") again();
      else finish(next.code === "forbidden" ? next.message : "The call has ended.");
    };
    const again = () => {
      if (gone) return;
      setPhase("reconnecting");
      window.clearTimeout(timer);
      if (navigator.onLine === false && !stopWaiting) {
        // Tries are wasted without a network. The browser says when it is back.
        const back = () => {
          stopWaiting?.();
          attempt = 0;
          void rejoin();
        };
        const tooLong = window.setTimeout(() => finish("The connection was lost and couldn't be restored."), 120_000);
        window.addEventListener("online", back, { once: true });
        stopWaiting = () => {
          window.clearTimeout(tooLong);
          window.removeEventListener("online", back);
          stopWaiting = null;
        };
        return;
      }
      if (attempt >= RETRY_MS.length) return finish("The connection was lost and couldn't be restored.");
      timer = window.setTimeout(() => void rejoin(), RETRY_MS[attempt++]);
    };
    const enter = async ({ url, token }: CallTicket) => {
      const saved = chosenDevices();
      const next = new Room({
        adaptiveStream: true,
        dynacast: true,
        // We say goodbye ourselves: a page the person decides to stay on must not lose its call.
        disconnectOnPageLeave: false,
        audioCaptureDefaults: { deviceId: saved.audioinput, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        videoCaptureDefaults: { deviceId: saved.videoinput, resolution: VideoPresets.h720.resolution },
        audioOutput: saved.audiooutput ? { deviceId: saved.audiooutput } : undefined,
        publishDefaults: { videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360], dtx: true, red: true },
      });
      room.current?.removeAllListeners();
      void room.current?.disconnect();
      room.current = next;
      for (const event of REFRESH_ON) next.on(event, refresh);
      next.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        refresh();
        const others = speakers.filter((person) => !person.isLocal).map((person) => person.identity);
        setSpeaker((current) => (current && others.includes(current) ? current : (others[0] ?? current)));
      });
      next.on(RoomEvent.TrackPublished, applySaving);
      followOwnMedia(next, (own) => Object.assign(wanted, own));
      next.on(RoomEvent.AudioPlaybackStatusChanged, () => setSoundBlocked(!next.canPlaybackAudio));
      next.on(RoomEvent.MediaDevicesError, (error) => setProblem(blocked(error) ? "The browser blocked a device. Allow it in the address bar." : "A camera or microphone stopped working."));
      next.on(RoomEvent.Reconnecting, () => setPhase("reconnecting"));
      next.on(RoomEvent.SignalReconnecting, () => setPhase("reconnecting"));
      next.on(RoomEvent.Reconnected, () => {
        setPhase("connected");
        refresh();
      });
      next.on(RoomEvent.Disconnected, (reason) => {
        if (room.current !== next || gone || reason === DisconnectReason.CLIENT_INITIATED) return;
        if (reason === DisconnectReason.ROOM_DELETED) return finish(null);
        if (reason === DisconnectReason.PARTICIPANT_REMOVED) return finish("You're no longer in this call.");
        if (reason === DisconnectReason.DUPLICATE_IDENTITY) return finish("You joined this call in another window.");
        again();
      });
      await next.connect(url, token);
      if (gone || room.current !== next) return void next.disconnect();
      attempt = 0;
      setPhase("connected");
      setSoundBlocked(!next.canPlaybackAudio);
      if (savingRef.current) for (const person of next.remoteParticipants.values()) person.trackPublications.forEach((publication) => applySaving(publication as RemoteTrackPublication));
      refresh();
      const { localParticipant } = next;
      if (wanted.mic) await localParticipant.setMicrophoneEnabled(true).catch((error: unknown) => setProblem(blocked(error) ? "Your microphone is blocked. Allow it in the address bar to be heard." : "No microphone was found. You can still listen."));
      if (wanted.camera) await localParticipant.setCameraEnabled(true).catch((error: unknown) => setProblem(blocked(error) ? (wanted.mic && !localParticipant.isMicrophoneEnabled ? "Your microphone and camera are blocked. Allow them in the address bar." : "Your camera is blocked. Allow it in the address bar to be seen.") : "Your camera couldn't start. Another app may be using it."));
      refresh();
    };
    void enter(ticket).catch(again);

    /* The page goes: closed, reloaded or left. The server keeps the seat for a moment. */
    const hide = () => {
      const local = room.current?.localParticipant;
      leavingPage.current(room.current?.state === "connected" && local ? { mic: local.isMicrophoneEnabled, camera: local.isCameraEnabled } : { ...wanted });
      navigator.sendBeacon("/api/communicate/calls", new Blob([JSON.stringify({ do: "away", callId: ticket.call.id })], { type: "application/json" }));
      void room.current?.disconnect();
    };
    // "Back" may show this very page again, with its connection gone.
    const show = (event: PageTransitionEvent) => event.persisted && again();
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);

    const stopRepairs = watchFrozenVideo(() => room.current);
    const stopWatching = watchDevices(() => room.current, {
      lost: (label) => {
        setProblem(`${label} was disconnected. The call goes on with your computer's default device.`);
        refresh();
      },
      offer: setOffer,
    });

    return () => {
      gone = true;
      window.clearTimeout(timer);
      stopWaiting?.();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      stopWatching();
      stopRepairs();
      room.current?.removeAllListeners();
      void room.current?.disconnect();
      room.current = null;
    };
    // The call stays the same for as long as this is mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = React.useCallback(
    async (what: "mic" | "camera" | "screen") => {
      const local = room.current?.localParticipant;
      if (!local) return;
      try {
        if (what === "mic") await local.setMicrophoneEnabled(!local.isMicrophoneEnabled);
        if (what === "camera") await local.setCameraEnabled(!local.isCameraEnabled);
        if (what === "screen") await local.setScreenShareEnabled(!local.isScreenShareEnabled, { audio: true });
        setProblem(null);
      } catch (error) {
        const name = { mic: "microphone", camera: "camera", screen: "screen" }[what];
        // Closing the screen picker is a choice, not an error.
        if (what !== "screen" || !blocked(error)) setProblem(blocked(error) ? `Your ${name} is blocked. Allow it in the address bar.` : `Your ${name} couldn't be switched on.`);
      }
      refresh();
    },
    [refresh],
  );

  const pickDevice = React.useCallback(async (kind: DeviceKind, deviceId: string) => {
    try {
      await room.current?.switchActiveDevice(kind, deviceId);
      setDevices(rememberDevice(kind, deviceId));
      setProblem(null);
    } catch {
      setProblem("That device couldn't be used. It may be busy or unplugged.");
    }
    refresh();
  }, [refresh]);

  const takeOffer = React.useCallback(async () => {
    if (!offer) return;
    setOffer(null);
    for (const [kind, deviceId] of Object.entries(offer.devices)) await pickDevice(kind as DeviceKind, deviceId);
  }, [offer, pickDevice]);

  /** The other camera of a phone. */
  const flipCamera = React.useCallback(async () => {
    const cameras = (await listDevices()).filter((device) => device.kind === "videoinput" && device.deviceId);
    const now = room.current?.getActiveDevice("videoinput");
    const next = cameras[(cameras.findIndex((device) => device.deviceId === now) + 1) % cameras.length];
    if (next) await pickDevice("videoinput", next.deviceId);
  }, [pickDevice]);

  const saveData = React.useCallback((on: boolean) => {
    savingRef.current = on;
    setSaving(on);
    for (const person of room.current?.remoteParticipants.values() ?? []) person.trackPublications.forEach((publication) => applySaving(publication as RemoteTrackPublication));
    refresh();
  }, [applySaving, refresh]);

  const startSound = React.useCallback(async () => {
    await room.current?.startAudio().catch(() => undefined);
    setSoundBlocked(!(room.current?.canPlaybackAudio ?? true));
  }, []);

  return {
    phase, people, sounds, speaker, problem, soundBlocked, devices, offer, saving, microphone,
    dismissProblem: React.useCallback(() => setProblem(null), []),
    dismissOffer: React.useCallback(() => setOffer(null), []),
    takeOffer, startSound, toggle, pickDevice, flipCamera, saveData,
  };
}
