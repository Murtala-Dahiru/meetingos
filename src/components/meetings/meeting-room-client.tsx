"use client";

/**
 * The live meeting room client — orchestrates the real media session.
 *
 * Flow: pre-join (device preview + permissions) → join (server evaluates
 * authorization, mints the scoped token) → live room (gallery / speaker /
 * presentation layouts, toolbar, chat, participants, waiting room, host
 * controls) → leave / end screens.
 *
 * Every media state comes from the LiveKit room via the engine hook; every
 * authorization decision comes from the server APIs. The client renders
 * states — it never decides them.
 */

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Loader2,
  Lock,
  LogIn,
  PhoneOff,
  Users,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

import { Input } from "@/components/ui/input";
import { useMeetingEngine, type MeetingJoinInfo } from "@/lib/meetings/use-meeting-engine";
import { LiveRoom } from "@/components/meetings/live-room";
import type { WaitingGuest } from "@/components/meetings/meeting-participants-panel";
import { cn } from "@/lib/utils";

export interface MeetingRoomClientProps {
  meetingId: string;
  meetingTitle: string;
  hostName: string;
  scheduledStartUtc: string | null;
  isGuest: boolean;
  initialDisplayName: string;
  requiresPasscode: boolean;
  waitingRoomEnabled: boolean;
}

type Phase =
  | "prejoin"
  | "joining"
  | "waiting"
  | "live"
  | "left"
  | "ended"
  | "kicked"
  | "denied";

interface MeetingStateInfo {
  meeting: {
    id: string;
    title: string;
    status: string;
    isOrganizer: boolean;
    requiresPasscode: boolean;
    waitingRoomEnabled: boolean;
    guestsAllowed: boolean;
  };
  room: {
    status: string;
    locked: boolean;
    participantCount: number;
    waitingCount: number;
  } | null;
  me: { state: string; role: string | null; name: string; muteRequestedAt: string | null };
}

const DENY_MESSAGES: Record<string, string> = {
  ended: "This meeting has ended.",
  expired: "This meeting link has expired.",
  cancelled: "This meeting was cancelled.",
  locked: "The host locked this meeting — nobody new can join right now.",
  removed: "You were removed from this meeting by the host.",
  denied: "The host denied your request to join.",
  "passcode-invalid": "That passcode doesn't match. Ask the host for the correct one.",
  "guests-disallowed": "This meeting requires a MeetingOS account to join.",
  "not-found": "We couldn't find that meeting.",
  "not-configured": "Video isn't configured on this deployment.",
};

export function MeetingRoomClient(props: MeetingRoomClientProps) {
  const engine = useMeetingEngine();
  const [phase, setPhase] = React.useState<Phase>("prejoin");
  const [displayName, setDisplayName] = React.useState(props.initialDisplayName);
  const [passcode, setPasscode] = React.useState("");
  const [denyReason, setDenyReason] = React.useState<string | null>(null);
  const [joinError, setJoinError] = React.useState<string | null>(null);
  const [withCamera, setWithCamera] = React.useState(true);
  const [withMic, setWithMic] = React.useState(true);
  const [devicesOpen, setDevicesOpen] = React.useState(false);
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [recordConsentOpen, setRecordConsentOpen] = React.useState(false);
  const [waitingGuests, setWaitingGuests] = React.useState<WaitingGuest[]>([]);
  const [joinLinkUrl, setJoinLinkUrl] = React.useState(`/meetings/join/${props.meetingId}`);
  React.useEffect(() => {
    const url = `/meetings/join/${props.meetingId}`;
    const id = window.setTimeout(() => setJoinLinkUrl(`${window.location.origin}${url}`), 0);
    return () => window.clearTimeout(id);
  }, [props.meetingId]);
  const [locked, setLocked] = React.useState(false);
  const [joinedAs, setJoinedAs] = React.useState<MeetingJoinInfo | null>(null);

  // ----- device enumeration (pre-join + settings) --------------------------

  const [devices, setDevices] = React.useState<MediaDeviceInfo[]>([]);
  const [selectedMic, setSelectedMic] = React.useState<string>("");
  const [selectedCam, setSelectedCam] = React.useState<string>("");
  const [selectedSpeaker, setSelectedSpeaker] = React.useState<string>("");

  React.useEffect(() => {
    let active = true;
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((list) => {
        if (!active) return;
        setDevices(list);
        setSelectedMic((current) => current || list.find((d) => d.kind === "audioinput")?.deviceId || "");
        setSelectedCam((current) => current || list.find((d) => d.kind === "videoinput")?.deviceId || "");
        setSelectedSpeaker((current) => current || list.find((d) => d.kind === "audiooutput")?.deviceId || "");
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const mics = devices.filter((d) => d.kind === "audioinput");
  const cams = devices.filter((d) => d.kind === "videoinput");
  const speakers = devices.filter((d) => d.kind === "audiooutput");

  // ----- waiting-room + locked polling (guests and hosts) ------------------

  const isHost = joinedAs?.participant.role === "host" || joinedAs?.participant.role === "cohost";
  const meetingApi = `/api/meetings/${props.meetingId}`;

  const attemptJoinRef = React.useRef<() => void>(() => undefined);

  const pollState = React.useCallback(async () => {
    try {
      const response = await fetch(`${meetingApi}/state`);
      if (!response.ok) return;
      const data = (await response.json()) as { ok: boolean } & MeetingStateInfo;
      if (!data.ok) return;
      setLocked(Boolean(data.room?.locked));
      if (isHost) {
        const hostResponse = await fetch(`${meetingApi}/host`);
        if (hostResponse.ok) {
          const hostData = (await hostResponse.json()) as {
            ok: boolean;
            locked?: boolean;
            waiting?: WaitingGuest[];
          };
          if (hostData.ok && hostData.waiting) setWaitingGuests(hostData.waiting);
        }
      }
      // Waiting-room flow: when the host admits us (our admission/participant
      // row says "joined"), re-attempt the join — but ONLY while we are
      // actually waiting. "joined" is also the steady state of everyone
      // already in the meeting; re-joining on every poll would tear the
      // live room down every few seconds.
      if (phase === "waiting" && data.me.state === "joined") {
        attemptJoinRef.current();
      }
    } catch {
      // Network hiccup — the next poll will catch up.
    }
  }, [meetingApi, isHost]);

  React.useEffect(() => {
    if (phase !== "live" && phase !== "waiting") return;
    const interval = window.setInterval(() => void pollState(), 4000);
    return () => window.clearInterval(interval);
  }, [phase, pollState]);

  // ----- join flow ---------------------------------------------------------

  const attemptJoin = React.useCallback(
    async () => {
      setJoinError(null);
      setPhase("joining");
      try {
        const response = await fetch("/api/meetings/join", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            meetingId: props.meetingId,
            displayName: displayName.trim() || undefined,
            passcode: passcode.trim() || undefined,
          }),
        });
        const data = (await response.json().catch(() => null)) as
          | { ok: boolean; code?: string; message?: string; waiting?: boolean }
          | null;
        if (!data) {
          setJoinError("Couldn't reach the meeting service. Check your connection.");
          setPhase("prejoin");
          return;
        }
        if (data.waiting) {
          setPhase("waiting");
          return;
        }
        if (!data.ok) {
          const code = data.code ?? "denied";
          if (DENY_MESSAGES[code]) {
            setDenyReason(code);
            setPhase("denied");
          } else {
            setJoinError(data.message ?? "Couldn't join the meeting.");
            setPhase("prejoin");
          }
          return;
        }
        // data.ok true → we need the token payload; join returns full info.
        // (The response includes token + wsUrl when admitted.)
        const admitted = data as unknown as {
          ok: true;
          meeting: { id: string; title: string };
          participant: { id: string; identity: string; name: string; role: string };
          token: string;
          wsUrl: string;
        };
        setJoinedAs({
          token: admitted.token,
          wsUrl: admitted.wsUrl,
          meetingId: admitted.meeting.id,
          title: admitted.meeting.title,
          participant: admitted.participant,
        });
        setPhase("live");
        await engine.connect(
          {
            token: admitted.token,
            wsUrl: admitted.wsUrl,
            meetingId: admitted.meeting.id,
            title: admitted.meeting.title,
            participant: admitted.participant,
          },
          { withCamera, withMic },
        );
      } catch {
        setJoinError("Couldn't reach the meeting service. Check your connection.");
        setPhase("prejoin");
      }
    },
    [displayName, passcode, props.meetingId, withCamera, withMic, engine],
  );
  React.useEffect(() => {
    attemptJoinRef.current = () => void attemptJoin();
  }, [attemptJoin]);

  // ----- host actions ------------------------------------------------------

  const hostAction = React.useCallback(
    async (action: string, extra: Record<string, unknown> = {}) => {
      const response = await fetch(`${meetingApi}/host`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      if (response.ok && action === "lock") setLocked(true);
      if (response.ok && action === "unlock") setLocked(false);
      void pollState();
    },
    [meetingApi, pollState],
  );

  // ----- engine → phase mapping -------------------------------------------
  // Derived: engine disconnect states override the local phase without an
  // extra state copy (no cascading setState in effects).
  const enginePhase: Phase | null =
    phase === "live"
      ? engine.status === "ended"
        ? "ended"
        : engine.status === "kicked"
          ? "kicked"
          : engine.status === "disconnected"
            ? "left"
            : null
      : null;
  const effectivePhase = enginePhase ?? phase;

  // ========================================================================
  // Screens
  // ========================================================================

  if (effectivePhase === "denied") {
    return (
      <CenteredCard icon={<Lock className="size-8 text-amber-500" aria-hidden="true" />}>
        <h1 className="text-lg font-semibold">{DENY_MESSAGES[denyReason ?? "denied"] ?? "You can't join this meeting."}</h1>
        <p className="text-sm text-muted-foreground">Contact the meeting host if you think this is a mistake.</p>
        <Link href="/meetings" className={buttonVariants({ variant: "outline" })}>Back to Meetings</Link>
      </CenteredCard>
    );
  }

  if (effectivePhase === "ended") {
    return (
      <CenteredCard icon={<PhoneOff className="size-8 text-brand-600" aria-hidden="true" />}>
        <h1 className="text-lg font-semibold">The meeting has ended</h1>
        <p className="text-sm text-muted-foreground">
          Chat, notes, and artifacts remain available in the meeting workspace.
        </p>
        <Link href={`/meetings/${props.meetingId}`} className={buttonVariants({ variant: "primary" })}>Open meeting workspace</Link>
      </CenteredCard>
    );
  }

  if (effectivePhase === "kicked") {
    return (
      <CenteredCard icon={<Users className="size-8 text-red-500" aria-hidden="true" />}>
        <h1 className="text-lg font-semibold">You were removed from the meeting</h1>
        <p className="text-sm text-muted-foreground">The host removed you from this meeting.</p>
        <Link href="/meetings" className={buttonVariants({ variant: "outline" })}>Back to Meetings</Link>
      </CenteredCard>
    );
  }

  if (effectivePhase === "left") {
    return (
      <CenteredCard icon={<PhoneOff className="size-8 text-brand-600" aria-hidden="true" />}>
        <h1 className="text-lg font-semibold">You left the meeting</h1>
        <p className="text-sm text-muted-foreground">The meeting is still running — you can rejoin while it is live.</p>
        <div className="flex gap-2">
          <Button onClick={() => void attemptJoin()}>Rejoin</Button>
          <Link href="/meetings" className={buttonVariants({ variant: "outline" })}>Back to Meetings</Link>
        </div>
      </CenteredCard>
    );
  }

  if (effectivePhase === "waiting") {
    return (
      <CenteredCard icon={<Loader2 className="size-8 animate-spin text-brand-600" aria-hidden="true" />}>
        <h1 className="text-lg font-semibold">You are in the waiting room</h1>
        <p className="text-sm text-muted-foreground">
          The host has been notified. You will join automatically as soon as you are admitted.
        </p>
        <p className="text-xs text-muted-foreground">Meeting: {props.meetingTitle}</p>
        <Button variant="outline" onClick={() => setPhase("prejoin")}>
          Cancel
        </Button>
      </CenteredCard>
    );
  }

  if (effectivePhase === "joining") {
    return (
      <CenteredCard icon={<Loader2 className="size-8 animate-spin text-brand-600" aria-hidden="true" />}>
        <h1 className="text-lg font-semibold">Joining…</h1>
        <p className="text-sm text-muted-foreground">Connecting to the meeting room.</p>
      </CenteredCard>
    );
  }

  // ----- pre-join ----------------------------------------------------------

  if (effectivePhase === "prejoin") {
    return (
      <div className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-5xl flex-col items-center justify-center gap-8 px-4 py-10 lg:flex-row lg:gap-12">
        <PreJoinPreview
          displayName={displayName}
          onDisplayNameChange={setDisplayName}
          isGuest={props.isGuest}
          withCamera={withCamera}
          withMic={withMic}
          onWithCameraChange={setWithCamera}
          onWithMicChange={setWithMic}
          camCount={cams.length}
          micCount={mics.length}
        />
        <div className="w-full max-w-sm space-y-6">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{props.meetingTitle}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Hosted by {props.hostName}
              {props.scheduledStartUtc
                ? ` · ${new Date(props.scheduledStartUtc).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`
                : ""}
            </p>
          </div>

          {props.isGuest ? (
            <div className="space-y-2">
              <label htmlFor="display-name" className="text-sm font-medium">Your name</label>
              <Input
                id="display-name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="How should we introduce you?"
                maxLength={80}
              />
            </div>
          ) : null}

          {props.requiresPasscode ? (
            <div className="space-y-2">
              <label htmlFor="passcode" className="text-sm font-medium">Passcode</label>
              <Input
                id="passcode"
                type="password"
                value={passcode}
                onChange={(event) => setPasscode(event.target.value)}
                placeholder="Meeting passcode"
                autoComplete="off"
              />
            </div>
          ) : null}

          {joinError ? (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {joinError}
            </p>
          ) : null}

          <Button size="lg" className="w-full" onClick={() => void attemptJoin()}>
            <LogIn className="mr-2 size-4" aria-hidden="true" />
            Join now
          </Button>
          <p className="text-center text-xs leading-relaxed text-muted-foreground">
            {props.waitingRoomEnabled && !props.isGuest
              ? "The host may admit you from the waiting room. "
              : ""}
            Your camera and microphone stay off until you join.
          </p>
        </div>
      </div>
    );
  }

  // ----- live meeting ------------------------------------------------------
  // Phase 5: the live meeting renders through the Live Room — three room
  // modes around the fully preserved Phase 4 media experience. All dialogs
  // stay mounted here so device changes and recording consent work as before.

  return (
    <div className="relative h-[calc(100vh-3.5rem)]">
      <LiveRoom
        meetingId={props.meetingId}
        meetingTitle={props.meetingTitle}
        isGuest={props.isGuest}
        locked={locked}
        waitingGuests={waitingGuests}
        engine={engine}
        onHostAction={(action, extra) => void hostAction(action, extra)}
        onLeave={(endForEveryone) => void engine.leave(endForEveryone)}
        onOpenDevices={() => setDevicesOpen(true)}
        onOpenDetails={() => setDetailsOpen(true)}
        onRecordConsent={() => setRecordConsentOpen(true)}
        joinLinkUrl={joinLinkUrl}
      />

      {/* devices dialog */}
      <Dialog open={devicesOpen} onOpenChange={setDevicesOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Devices &amp; settings</DialogTitle>
            <DialogDescription>
              Switch devices during the meeting. Changes apply immediately.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="mic-select" className="text-sm font-medium">Microphone</label>
              <Select value={selectedMic} onValueChange={(value) => { setSelectedMic(value); void engine.switchDevice("audioinput", value); }}>
                <SelectTrigger id="mic-select"><SelectValue placeholder="Default microphone" /></SelectTrigger>
                <SelectContent>
                  {mics.length === 0 ? <SelectItem value="none">No microphones found</SelectItem> :
                    mics.map((device) => (
                      <SelectItem key={device.deviceId} value={device.deviceId || "default"}>
                        {device.label || "Microphone"}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label htmlFor="cam-select" className="text-sm font-medium">Camera</label>
              <Select value={selectedCam} onValueChange={(value) => { setSelectedCam(value); void engine.switchDevice("videoinput", value); }}>
                <SelectTrigger id="cam-select"><SelectValue placeholder="Default camera" /></SelectTrigger>
                <SelectContent>
                  {cams.length === 0 ? <SelectItem value="none">No cameras found (audio-only)</SelectItem> :
                    cams.map((device) => (
                      <SelectItem key={device.deviceId} value={device.deviceId || "default"}>
                        {device.label || "Camera"}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label htmlFor="speaker-select" className="text-sm font-medium">Speaker</label>
              <Select value={selectedSpeaker} onValueChange={(value) => { setSelectedSpeaker(value); void engine.switchDevice("audiooutput", value); }}>
                <SelectTrigger id="speaker-select"><SelectValue placeholder="Default speaker" /></SelectTrigger>
                <SelectContent>
                  {speakers.length === 0 ? <SelectItem value="none">System default</SelectItem> :
                    speakers.map((device) => (
                      <SelectItem key={device.deviceId} value={device.deviceId || "default"}>
                        {device.label || "Speaker"}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* details dialog */}
      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Meeting details</DialogTitle>
          </DialogHeader>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Title</dt>
              <dd className="font-medium">{props.meetingTitle}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Host</dt>
              <dd className="font-medium">{props.hostName}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Join link</dt>
              <dd className="truncate font-mono text-xs">{joinLinkUrl}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Participants</dt>
              <dd className="font-medium">{engine.participants.length}</dd>
            </div>
          </dl>
        </DialogContent>
      </Dialog>

      {/* recording consent dialog (host) */}
      <Dialog open={recordConsentOpen} onOpenChange={setRecordConsentOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record this meeting?</DialogTitle>
            <DialogDescription>
              Recording happens on your device and is saved to the meeting workspace. Everyone in the meeting
              sees a recording indicator while it runs. Only record with the consent of everyone present.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRecordConsentOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setRecordConsentOpen(false);
                void engine.startRecording();
              }}
              className="gap-2 bg-red-600 hover:bg-red-500"
            >
              <span className="size-2.5 rounded-full bg-white" aria-hidden="true" />
              Start recording
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pre-join preview — a REAL getUserMedia preview (no fake video)
// ---------------------------------------------------------------------------

function PreJoinPreview({
  displayName,
  onDisplayNameChange,
  isGuest,
  withCamera,
  withMic,
  onWithCameraChange,
  onWithMicChange,
  camCount,
  micCount,
}: {
  displayName: string;
  onDisplayNameChange: (value: string) => void;
  isGuest: boolean;
  withCamera: boolean;
  withMic: boolean;
  onWithCameraChange: (value: boolean) => void;
  onWithMicChange: (value: boolean) => void;
  camCount: number;
  micCount: number;
}) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const [permissionState, setPermissionState] = React.useState<"unknown" | "granted" | "denied" | "no-camera">("unknown");
  const [level, setLevel] = React.useState(0);

  React.useEffect(() => {
    let stream: MediaStream | null = null;
    let audioContext: AudioContext | null = null;
    let raf = 0;
    let cancelled = false;

    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: withCamera,
          audio: withMic,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        setPermissionState("granted");
        if (videoRef.current && withCamera) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        // Audio level meter (mic).
        if (withMic) {
          audioContext = new AudioContext();
          const source = audioContext.createMediaStreamSource(stream);
          const analyser = audioContext.createAnalyser();
          analyser.fftSize = 512;
          source.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteFrequencyData(data);
            const average = data.reduce((sum, value) => sum + value, 0) / data.length;
            setLevel(Math.min(1, average / 70));
            raf = requestAnimationFrame(tick);
          };
          tick();
        }
      } catch (error) {
        if (cancelled) return;
        if (error instanceof DOMException && error.name === "NotAllowedError") {
          setPermissionState("denied");
        } else {
          setPermissionState("no-camera");
        }
      }
    }
    void start();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((track) => track.stop());
      void audioContext?.close().catch(() => undefined);
    };
  }, [withCamera, withMic]);

  return (
    <div className="w-full max-w-xl space-y-4">
      <div className="relative aspect-video overflow-hidden rounded-2xl bg-slate-900 ring-1 ring-slate-950/10">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={cn("h-full w-full object-cover", permissionState !== "granted" && "hidden")}
        />
        {permissionState !== "granted" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-sm text-white/70">
            {permissionState === "denied" ? (
              <>
                <AlertTriangle className="size-8 text-amber-400" aria-hidden="true" />
                <p className="font-medium text-amber-200">Camera/microphone permission denied</p>
                <p className="max-w-sm text-xs leading-relaxed">
                  Click the camera icon in the browser address bar, allow camera and microphone,
                  then retry. You can also join with devices off.
                </p>
              </>
            ) : permissionState === "no-camera" ? (
              <>
                <Users className="size-8 opacity-50" aria-hidden="true" />
                <p className="font-medium">No camera available</p>
                <p className="text-xs">You can still join with microphone only (audio-only).</p>
              </>
            ) : (
              <Loader2 className="size-8 animate-spin opacity-50" aria-hidden="true" />
            )}
          </div>
        ) : null}
        {/* audio level bar */}
        <div className="absolute bottom-3 left-3 flex h-2 items-end gap-0.5" aria-hidden="true">
          {Array.from({ length: 12 }).map((_, index) => (
            <span
              key={index}
              className={cn(
                "w-1 rounded-full transition-all duration-75",
                index / 12 < level ? "bg-emerald-400" : "bg-white/20",
              )}
              style={{ height: `${4 + (index % 3) * 2}px` }}
            />
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {isGuest ? (
          <Input
            value={displayName}
            onChange={(event) => onDisplayNameChange(event.target.value)}
            placeholder="Your name"
            aria-label="Your display name"
            className="max-w-56"
            maxLength={80}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {camCount === 0 ? "No camera detected — audio-only join." : `${camCount} camera${camCount === 1 ? "" : "s"} · ${micCount} microphone${micCount === 1 ? "" : "s"} detected`}
          </p>
        )}
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch checked={withCamera} onCheckedChange={onWithCameraChange} disabled={camCount === 0} />
            Camera
          </label>
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch checked={withMic} onCheckedChange={onWithMicChange} disabled={micCount === 0} />
            Microphone
          </label>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function CenteredCard({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center px-4">
      <div className="flex max-w-md flex-col items-center gap-4 rounded-2xl border bg-background p-10 text-center shadow-sm">
        {icon}
        {children}
      </div>
    </div>
  );
}
