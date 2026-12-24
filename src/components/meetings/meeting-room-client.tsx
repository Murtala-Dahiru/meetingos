"use client";

/**
 * The join page: check camera and sound, ask the server for a place, wait if
 * the host has to let you in. The live meeting itself is in the layer above
 * the pages (meeting-layer.tsx), so this page can be left without leaving
 * the meeting. The server decides who gets in; this only shows what it said.
 */

import * as React from "react";
import Link from "next/link";
import { CameraOff, Check, Loader2, Lock, LogIn, Mic, MicOff, PhoneOff, UserX, Video as VideoIcon, VideoOff, WifiOff, type LucideIcon } from "lucide-react";
import AppLoading from "@/app/(app)/loading";
import { useCalls } from "@/components/communicate/call-layer";
import { GuestHeader } from "@/components/meetings/join-frame";
import { MicCheck, usePreview, type PreviewState } from "@/components/meetings/media-check";
import { DeviceSettings } from "@/components/meetings/meeting-devices";
import { loadMeetingSession, useMeetings } from "@/components/meetings/meeting-layer";
import { Avatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { LocalTime } from "@/components/ui/local-time";
import { useBackgroundBlur } from "@/lib/live/background-blur";
import { chosenDevices, rememberDevice, type ChosenDevices } from "@/lib/live/devices";
import { askForSeat, joinPath } from "@/lib/meetings/join";
import { usePreferences } from "@/lib/meetings/preferences";
import { useRunningMeeting } from "@/lib/meetings/running";
import type { MediaChoice } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

export interface MeetingRoomClientProps {
  meetingId: string;
  /** The secret of the link in this page's address, unless it was opened by the meeting's id. */
  link?: string;
  /** Null until the passcode was entered. */
  meetingTitle: string | null;
  hostName: string | null;
  scheduledStartUtc: string | null;
  live: boolean;
  isGuest: boolean;
  initialDisplayName: string;
  /** The person's own picture. */
  photo: string | null;
  ended: boolean;
  /** The organizer or an administrator. */
  isHost: boolean;
  requiresPasscode: boolean;
  waitingRoomEnabled: boolean;
}

type Phase = "prejoin" | "joining" | "waiting" | "ended" | "denied";

/** These can be put right on the join screen; the others are final. */
const FIXABLE = ["passcode-required", "passcode-invalid", "rate-limited", "media-error", "invalid", "full"];
/** Final for now, but worth another try later, or with an account. */
const LATER = ["locked", "not-configured"];
const WITH_ACCOUNT = ["guests-disallowed", "invited-only"];

export function MeetingRoomClient(props: MeetingRoomClientProps) {
  const { meetingId, link } = props;
  const meetings = useMeetings();
  const { enter: goIn, current, over, resuming } = meetings;
  const [phase, setPhase] = React.useState<Phase>(props.ended ? "ended" : "prejoin");
  const [name, setName] = React.useState(props.initialDisplayName);
  const [passcode, setPasscode] = React.useState("");
  const [needsPasscode, setNeedsPasscode] = React.useState(props.requiresPasscode);
  const [error, setError] = React.useState<string | null>(null);
  const [refusal, setRefusal] = React.useState({ code: "", message: "" });
  const [title, setTitle] = React.useState(props.meetingTitle ?? "Private meeting");
  /** While waiting: whether the meeting runs yet, and whether the server still answers. */
  const [queue, setQueue] = React.useState({ live: props.live, lost: false });
  const [preferences, setPreferences] = usePreferences();
  const media: MediaChoice = { mic: preferences.mic, camera: preferences.camera };
  const { mic, camera } = media;

  React.useEffect(() => void loadMeetingSession(), []);

  const enter = React.useCallback(async () => {
    setError(null);
    setPhase("joining");
    const answer = await askForSeat({ meetingId, link, displayName: name, passcode });
    if (answer.kind === "seat") {
      // The layer takes over; when the meeting is over this page is back.
      setPhase("prejoin");
      return goIn({ meetingId, link, title: answer.join.title, hostName: answer.join.hostName || (props.hostName ?? ""), isHost: props.isHost, isGuest: props.isGuest, displayName: name, passcode, join: answer.join, media: { mic, camera }, surface: "full" });
    }
    if (answer.kind === "waiting") {
      if (answer.title) setTitle(answer.title);
      return setPhase("waiting");
    }
    if (answer.kind === "offline") {
      setError("MeetingOS couldn't be reached. Check your connection and try again.");
      return setPhase("prejoin");
    }
    if (answer.code === "ended") return setPhase("ended");
    if (answer.code.startsWith("passcode")) setNeedsPasscode(true);
    if (FIXABLE.includes(answer.code)) {
      setError(answer.message);
      return setPhase("prejoin");
    }
    setRefusal(answer);
    setPhase("denied");
  }, [camera, goIn, link, meetingId, mic, name, passcode, props.hostName, props.isGuest, props.isHost]);

  // In the waiting room: ask how it stands, which also keeps the place in line.
  React.useEffect(() => {
    if (phase !== "waiting") return;
    let asking = false;
    const timer = window.setInterval(async () => {
      if (asking) return;
      asking = true;
      const response = await fetch(`/api/meetings/${meetingId}/state`, { cache: "no-store" }).catch(() => null);
      const data = (await response?.json().catch(() => null)) as { ok: boolean; code?: string; meeting: { status: string }; room: { status: string } | null; me: { state: string } } | null;
      asking = false;
      if (!data) return setQueue((now) => ({ ...now, lost: true }));
      // No longer in the queue: the rules changed, or the link was taken back. Asking again says which.
      if (data.code === "not-found" || (data.ok && data.me.state === "unknown" && data.meeting.status === "scheduled")) return void enter();
      if (!data.ok) return;
      setQueue({ live: data.room?.status === "active", lost: false });
      if (data.me.state === "admitted" || data.me.state === "joined") return void enter();
      if (data.me.state === "denied" || data.me.state === "removed") {
        setRefusal({ code: "denied", message: "The host didn't let you in." });
        return setPhase("denied");
      }
      if (data.meeting.status === "completed") setPhase("ended");
    }, 2500);
    return () => window.clearInterval(timer);
  }, [enter, meetingId, phase]);

  const home = props.isGuest ? null : (
    <Link href="/meetings" className={buttonVariants({ variant: "outline" })}>
      Back to Meetings
    </Link>
  );
  const signIn = <Link href={`/sign-in?next=${encodeURIComponent(joinPath({ meetingId, link }))}`} className={buttonVariants({ variant: "outline" })}>Sign in</Link>;
  // An offer after the meeting, never a condition before it.
  const account = props.isGuest ? (
    <Link href="/sign-up?next=%2Fmeetings" className={buttonVariants({ variant: "outline" })}>
      Create an account
    </Link>
  ) : null;
  const workspace = props.isGuest ? null : (
    <Link href={`/meetings/${meetingId}`} className={buttonVariants({ variant: "outline" })}>
      Open the workspace
    </Link>
  );
  const again = <Button onClick={() => { meetings.forget(); void enter(); }}>Join again</Button>;

  // The meeting is on the screen above this page. Made small, it shows this until the next page is there.
  if (current?.meetingId === meetingId) return <AppLoading />;
  if (resuming === meetingId) return <Screen icon={Loader2} spin title="Going back into the meeting…" text={title} />;
  if (phase === "joining") return <Screen icon={Loader2} spin title="Joining…" text={title} />;
  if (phase === "waiting") {
    return (
      <Screen
        icon={queue.lost ? WifiOff : Loader2}
        spin={!queue.lost}
        title={queue.lost ? "Connection lost" : queue.live ? "Waiting for the host to let you in" : "The meeting hasn't started yet"}
        text={
          queue.lost
            ? "Trying to reach MeetingOS again. Keep this page open."
            : queue.live
              ? `The host of “${title}” sees that you're here. You join by yourself as soon as they let you in.`
              : `You're in the waiting room of “${title}”. Keep this page open, and the host can let you in when they arrive.`
        }
      >
        <Button
          variant="outline"
          onClick={() => {
            navigator.sendBeacon(`/api/meetings/${meetingId}/state`);
            setPhase("prejoin");
          }}
        >
          Stop waiting
        </Button>
      </Screen>
    );
  }
  if (phase === "denied") {
    return (
      <Screen icon={Lock} title="You can't join this meeting" text={refusal.message}>
        {LATER.includes(refusal.code) ? <Button onClick={() => void enter()}>Try again</Button> : null}
        {props.isGuest && WITH_ACCOUNT.includes(refusal.code) ? signIn : null}
        {home}
      </Screen>
    );
  }
  const last = over?.meetingId === meetingId ? over : null;
  if (phase === "ended" || last?.kind === "ended") {
    return (
      <Screen icon={Check} title="This meeting has ended" text={props.isGuest ? "Thank you for joining. You can close this page. With an account you keep your own notes and past meetings." : "Notes, decisions, actions and the chat are in its workspace."}>
        {workspace}
        {home}
        {account}
      </Screen>
    );
  }
  if (last?.kind === "kicked") {
    return (
      <Screen icon={UserX} title="You were removed from the meeting" text="Ask the host if you think this was a mistake.">
        {home}
      </Screen>
    );
  }
  if (last?.kind === "replaced") {
    return (
      <Screen icon={PhoneOff} title="You joined from another window" text="The meeting goes on there. This window is no longer connected.">
        <Button onClick={() => { meetings.forget(); void enter(); }}>Use this window instead</Button>
      </Screen>
    );
  }
  if (last?.kind === "failed") {
    return (
      <Screen icon={WifiOff} title="The connection was lost" text={last.message ?? "Check your network, then join again."}>
        {again}
        {home}
      </Screen>
    );
  }
  if (last?.kind === "left") {
    return (
      <Screen icon={PhoneOff} title="You left the meeting" text="It goes on without you, and you can join again.">
        {again}
        {workspace}
        {home}
        {account}
      </Screen>
    );
  }
  return (
    <PreJoin
      {...props}
      signInTo={props.isGuest ? joinPath({ meetingId, link }) : undefined}
      name={name}
      onName={setName}
      passcode={needsPasscode ? passcode : null}
      onPasscode={setPasscode}
      media={media}
      onMedia={setPreferences}
      blur={preferences.blur}
      error={error}
      onJoin={() => void enter()}
    />
  );
}

/* ── Before joining ─────────────────────────────────────────────────────────── */

const PROBLEM: Record<"video" | "audio", Partial<Record<PreviewState, string>>> = {
  video: {
    blocked: "Your browser blocks the camera. Allow it next to the address bar, or join without it.",
    missing: "No camera could be started. Another app may be using it. You can join without it.",
    stopped: "The camera stopped. It may have been unplugged.",
  },
  audio: {
    blocked: "Your browser blocks the microphone. Allow it next to the address bar to be heard.",
    missing: "No microphone could be started. You can still join and listen.",
    stopped: "The microphone stopped. It may have been unplugged.",
  },
};

function PreJoin(
  props: MeetingRoomClientProps & {
    signInTo?: string;
    name: string;
    onName: (name: string) => void;
    /** Null when none is needed. */
    passcode: string | null;
    onPasscode: (passcode: string) => void;
    media: MediaChoice;
    onMedia: (change: Partial<MediaChoice> & { blur?: boolean }) => void;
    blur: boolean | null;
    error: string | null;
    onJoin: () => void;
  },
) {
  const { media, onMedia, passcode, error } = props;
  const [chosen, setChosen] = React.useState<ChosenDevices>(chosenDevices);
  const camera = usePreview("video", media.camera, chosen.videoinput);
  const mic = usePreview("audio", media.mic, chosen.audioinput);
  const blur = useBackgroundBlur(camera.stream?.getVideoTracks()[0], props.blur);
  const call = useCalls().current;
  const running = useRunningMeeting();
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  React.useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = camera.stream;
  }, [camera.stream]);

  const problems = [
    media.camera && PROBLEM.video[camera.state] ? { text: PROBLEM.video[camera.state]!, again: camera.again } : null,
    media.mic && PROBLEM.audio[mic.state] ? { text: PROBLEM.audio[mic.state]!, again: mic.again } : null,
  ].filter((problem) => problem !== null);
  const needsName = props.isGuest && !props.name.trim();
  const recordingElsewhere = running?.recording ?? false;
  const toggles = [
    { key: "mic", on: media.mic, label: "microphone", On: Mic, Off: MicOff },
    { key: "camera", on: media.camera, label: "camera", On: VideoIcon, Off: VideoOff },
  ] as const;

  return (
    // On small screens: picture, joining, then the devices. Beside each other where there is room.
    <div className={cn("relative", props.isGuest && "pt-16 [@media(max-height:480px)]:pt-12")}>
    {props.isGuest ? <GuestHeader signInTo={props.signInTo} /> : null}
    <div className={cn("mx-auto grid max-w-[680px] content-center gap-x-16 gap-y-7 px-4 py-6", props.isGuest ? "min-h-[calc(100svh-4rem)] [@media(max-height:480px)]:min-h-[calc(100svh-3rem)] lg:pb-20" : "min-h-[calc(100svh-var(--chrome-h))]", "pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-6 lg:max-w-[1200px] lg:grid-cols-[minmax(0,680px)_minmax(0,24rem)] lg:justify-center lg:gap-y-4", "[@media(max-height:480px)_and_(min-width:640px)]:max-w-[900px] [@media(max-height:480px)_and_(min-width:640px)]:grid-cols-2 [@media(max-height:480px)_and_(min-width:640px)]:content-start [@media(max-height:480px)_and_(min-width:640px)]:gap-x-8")}>
      <div className="min-w-0 space-y-4">
        <div className="relative aspect-video overflow-hidden rounded-3xl bg-[#13151a] text-white shadow-lg ring-1 ring-black/5 dark:ring-white/10">
          {camera.stream ? (
            <video ref={videoRef} autoPlay playsInline muted aria-label="Your camera" className="h-full w-full -scale-x-100 object-cover animate-fade-in" />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 pb-12 text-sm text-white/70">
              {media.camera && camera.state === "starting" ? (
                <Loader2 className="size-7 animate-spin" aria-label="Starting your camera" />
              ) : props.name.trim() ? (
                <span className="dark"><Avatar name={props.name} src={props.photo ?? undefined} className="size-20 text-2xl sm:size-24 sm:text-3xl" aria-hidden="true" /></span>
              ) : (
                <CameraOff className="size-7" aria-hidden="true" />
              )}
              {media.camera && camera.state === "starting" ? null : <p>{media.camera ? "Your camera isn't available" : "Your camera is off"}</p>}
            </div>
          )}
          <div className="absolute inset-x-0 bottom-4 flex justify-center gap-3">
            {toggles.map(({ key, on, label, On, Off }) => (
              <button
                key={key}
                type="button"
                onClick={() => onMedia({ [key]: !on })}
                aria-pressed={on}
                aria-label={on ? `Turn ${label} off` : `Turn ${label} on`}
                className={cn(
                  "flex size-12 items-center justify-center rounded-full transition-[background-color,transform] duration-(--motion-fast) active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                  on ? "bg-black/60 text-white hover:bg-black/80" : "bg-white text-[#b02a30] hover:bg-white/90",
                )}
              >
                {on ? <On className="size-[18px]" aria-hidden="true" /> : <Off className="size-[18px]" aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>
        {media.mic && mic.stream ? <MicCheck key={mic.stream.id} stream={mic.stream} /> : null}
        {blur ? (
          <label className="flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
            Blur my background
            <Switch checked={blur.on} onCheckedChange={(on) => onMedia({ blur: on })} aria-label="Blur my background" />
          </label>
        ) : null}
        {problems.map(({ text, again }) => (
          <p key={text} role="status" className="flex items-start gap-3 rounded-lg bg-warning-50 px-3 py-2 text-[13px] text-warning-700">
            <span className="flex-1">{text}</span>
            <button type="button" onClick={again} className="shrink-0 font-semibold underline underline-offset-2">Try again</button>
          </p>
        ))}
      </div>

      <form
        className="min-w-0 space-y-5 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-center [@media(max-height:480px)_and_(min-width:640px)]:col-start-2 [@media(max-height:480px)_and_(min-width:640px)]:row-span-2 [@media(max-height:480px)_and_(min-width:640px)]:row-start-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (!needsName && !recordingElsewhere) props.onJoin();
        }}
      >
        <div>
          <h1 className="text-[32px] font-semibold leading-[1.15] tracking-[-0.03em] text-foreground text-balance">{props.meetingTitle ?? "Private meeting"}</h1>
          <p className="mt-2.5 text-[15px] leading-6 text-muted-foreground">
            {props.live ? <span className="font-medium text-live-700">Live now{props.hostName ? " · " : ""}</span> : null}
            {props.hostName === null ? (props.live ? null : "Enter the passcode to join.") : `Hosted by ${props.isHost && !props.isGuest && props.hostName === props.initialDisplayName ? "you" : props.hostName}`}
            {props.scheduledStartUtc ? (
              <>
                {" · "}
                <LocalTime iso={props.scheduledStartUtc} options={{ dateStyle: "medium", timeStyle: "short" }} />
              </>
            ) : null}
          </p>
        </div>
        {props.isGuest ? (
          <div className="space-y-2">
            <label htmlFor="display-name" className="text-sm font-medium">
              Your name
            </label>
            <Input id="display-name" value={props.name} onChange={(event) => props.onName(event.target.value)} maxLength={80} autoComplete="name" autoCapitalize="words" placeholder="How others will see you" aria-describedby="guest-note" required />
            <p id="guest-note" className="text-[13px] text-muted-foreground">You join as a guest, without an account. Others see “Guest” next to your name. <Link href="/privacy" target="_blank" className="underline underline-offset-2 hover:text-foreground">Privacy</Link></p>
          </div>
        ) : null}
        {passcode !== null ? (
          <div className="space-y-2">
            <label htmlFor="passcode" className="text-sm font-medium">
              Passcode
            </label>
            <Input id="passcode" value={passcode} onChange={(event) => props.onPasscode(event.target.value)} autoComplete="off" />
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">
            {error}
          </p>
        ) : null}
        {running || call ? (
          <p role="status" className="rounded-lg bg-surface-strong px-3 py-2 text-[13px] text-foreground">
            {recordingElsewhere ? `You're recording “${running!.title}”. Stop the recording before you join another meeting.` : `You're in ${running ? `“${running.title}”` : `a call, ${call!.title}`}. Joining here leaves it.`}
          </p>
        ) : null}
        <Button type="submit" size="lg" className="w-full" disabled={needsName || recordingElsewhere}>
          <LogIn className="size-4" aria-hidden="true" />
          {props.isHost ? "Start or join" : props.waitingRoomEnabled ? "Ask to join" : "Join now"}
        </Button>
        {props.waitingRoomEnabled ? <p className="text-center text-xs text-muted-foreground">{props.live ? "The host lets people in one by one." : "The meeting hasn't started. You can wait here for the host."}</p> : null}
        {props.isGuest ? null : (
          <p className="text-center">
            <Link href="/meetings" className="text-[13px] font-medium text-muted-foreground hover:text-foreground hover:underline">
              Back to Meetings
            </Link>
          </p>
        )}
      </form>
      <div className="min-w-0">
        <DeviceSettings chosen={chosen} onPick={(kind, deviceId) => setChosen(rememberDevice(kind, deviceId))} refreshKey={`${camera.state}${mic.state}`} blocked={[...(camera.state === "blocked" ? ["videoinput" as const] : []), ...(mic.state === "blocked" ? ["audioinput" as const] : [])]} />
      </div>
    </div>
    </div>
  );
}

function Screen({ icon: Icon, spin, title, text, children }: { icon: LucideIcon; spin?: boolean; title: string; text?: string; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-[calc(100svh-var(--chrome-h))] items-center justify-center px-4 animate-fade-in">
      <div className="flex max-w-md flex-col items-center gap-4 p-6 text-center">
        <Icon className={cn("size-7 text-muted-foreground", spin && "animate-spin")} aria-hidden="true" />
        <div className="space-y-1.5" role="status">
          <h1 className="text-lg font-semibold">{title}</h1>
          {text ? <p className="text-sm text-muted-foreground">{text}</p> : null}
        </div>
        {children ? <div className="flex flex-wrap justify-center gap-2">{children}</div> : null}
      </div>
    </div>
  );
}
