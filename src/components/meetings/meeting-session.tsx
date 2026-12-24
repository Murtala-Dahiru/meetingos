"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useCalls } from "@/components/communicate/call-layer";
import { PipVideo, usePip } from "@/components/live/picture-in-picture";
import { LiveRoom, type RoomDialog } from "@/components/meetings/live-room";
import { MeetingDialogs } from "@/components/meetings/meeting-dialogs";
import { FloatingMeeting, PipMeeting } from "@/components/meetings/meeting-float";
import { type MeetingEnd, type MeetingStart, type MeetingSurface } from "@/components/meetings/meeting-layer";
import { mainPicture, MeetingPhotos } from "@/components/meetings/meeting-people";
import type { RoomPanel } from "@/components/meetings/meeting-toolbar";
import { RoomAudio } from "@/components/meetings/video-tile";
import { Button } from "@/components/ui/button";
import { morph } from "@/lib/communicate/motion";
import { useBackgroundBlur } from "@/lib/live/background-blur";
import { useBrowserControls } from "@/lib/live/use-browser-controls";
import { askForSeatAgain, joinPath } from "@/lib/meetings/join";
import { usePreferences } from "@/lib/meetings/preferences";
import { setRunningMeeting } from "@/lib/meetings/running";
import { useHostControls } from "@/lib/meetings/use-host-controls";
import { type EngineStatus, type MediaChoice, type MeetingEngine, useMeetingEngine } from "@/lib/meetings/use-meeting-engine";
import { canTranscribe, type SpokenLine, useSpeechToText } from "@/lib/meetings/use-speech-to-text";

const ENDS: Partial<Record<EngineStatus, MeetingEnd>> = { disconnected: "left", ended: "ended", kicked: "kicked", replaced: "replaced", failed: "failed" };
/** How long the page behind may take before the meeting goes small without it. */
const PATIENCE_MS = 300;
const surfaceOnScreen = () => document.querySelector<HTMLElement>("[data-meeting-surface] section");

/** One live meeting, whatever it looks like: the connection stays, only the picture of it changes. */
export function MeetingSession({ start, before, onOver, onGone, onLeavingPage }: {
  start: MeetingStart;
  /** The page the person was on before the meeting. */
  before: React.RefObject<string>;
  onOver: (kind: MeetingEnd, message: string | null) => void;
  /** Nothing is left to do, also no recording to save. */
  onGone: () => void;
  onLeavingPage: (media: MediaChoice, surface: MeetingSurface) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const calls = useCalls();
  const { meetingId } = start.join;
  const [surface, setSurface] = React.useState<MeetingSurface>(start.surface);
  const surfaceNow = React.useRef(surface);
  const [panel, setPanel] = React.useState<RoomPanel | null | undefined>(undefined);
  const [dialog, setDialog] = React.useState<RoomDialog | null>(null);
  const [preferences, setPreferences] = usePreferences();

  const latest = React.useRef({ onOver, onGone, onLeavingPage });
  React.useEffect(() => {
    latest.current = { onOver, onGone, onLeavingPage };
    surfaceNow.current = surface;
  });
  const seat = React.useCallback(() => askForSeatAgain({ meetingId, link: start.link, displayName: start.displayName, passcode: start.passcode }), [meetingId, start.link, start.displayName, start.passcode]);
  const engine = useMeetingEngine(seat, React.useCallback((media: MediaChoice) => latest.current.onLeavingPage(media, surfaceNow.current), []));
  const { connect, leave, toggleMic, toggleCamera } = engine;
  const me = engine.participants.find((person) => person.isLocal);
  const blur = useBackgroundBlur(me?.camera?.mediaStreamTrack, preferences.blur);
  const role = me?.role ?? start.join.participant.role;
  const isHost = role === "host" || role === "cohost";
  const { host, act } = useHostControls(engine, meetingId, isHost);

  // Leaves a call that is still going on, then goes in.
  const leaveCall = calls.leave;
  const inCall = React.useRef(calls.current !== null);
  React.useEffect(() => {
    // A moment later, so that a mount that is thrown away again never connects.
    const timer = window.setTimeout(() => {
      if (inCall.current) leaveCall();
      void connect(start.join, start.media);
    }, 0);
    return () => window.clearTimeout(timer);
    // The meeting stays the same for as long as this is mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── The end ──────────────────────────────────────────────────────────── */

  const end = ENDS[engine.status] ?? null;
  const said = React.useRef(false);
  React.useEffect(() => {
    if (!end) {
      said.current = false;
      return;
    }
    if (!said.current) {
      said.current = true;
      latest.current.onOver(end, engine.failure);
    }
    if (engine.recording === "off" && !engine.errors.recording) latest.current.onGone();
  }, [end, engine.errors.recording, engine.failure, engine.recording]);
  React.useEffect(() => {
    if (end) return;
    setRunningMeeting({ meetingId, title: start.title, recording: engine.recording !== "off", leave: () => void leave() });
    return () => setRunningMeeting(null);
  }, [end, engine.recording, leave, meetingId, start.title]);

  /* ── Large, small, or in a window of its own ──────────────────────────── */

  const here = pathname === joinPath(start);
  /** Made large again while the other page was still on its way: then that page doesn't make it small. */
  const [staysLarge, setStaysLarge] = React.useState(false);
  const [lastPath, setLastPath] = React.useState(pathname);
  if (lastPath !== pathname) {
    // Another page: the meeting makes room. Its own page: it takes the screen.
    setLastPath(pathname);
    if (here) setSurface("full");
    else if (surface === "full" && !staysLarge) setSurface("window");
    setStaysLarge(false);
    setDialog(null);
  }
  const from = React.useRef<DOMRect | null>(null);
  const waiting = React.useRef(0);
  React.useEffect(() => () => window.clearTimeout(waiting.current), []);
  const show = React.useCallback((next: MeetingSurface) => {
    from.current = surfaceOnScreen()?.getBoundingClientRect() ?? null;
    window.clearTimeout(waiting.current);
    setSurface(next);
  }, []);
  React.useLayoutEffect(() => {
    const element = surfaceOnScreen();
    if (element) morph(element, from.current);
    from.current = null;
  }, [surface]);

  const canMinimise = !start.isGuest;
  const [minimising, startLeaving] = React.useTransition();
  React.useEffect(() => {
    // So that making it small takes no time.
    if (canMinimise && here) router.prefetch(before.current);
  }, [before, canMinimise, here, router]);
  const maximise = () => {
    setStaysLarge(here && minimising);
    show("full");
  };
  const minimise = React.useCallback(() => {
    setDialog(null);
    if (!here) return show("window");
    // Usually the other page is there at once and the meeting makes room for it (above). A slow one isn't waited for.
    from.current = surfaceOnScreen()?.getBoundingClientRect() ?? null;
    waiting.current = window.setTimeout(() => show("window"), PATIENCE_MS);
    startLeaving(() => router.push(before.current));
  }, [before, here, router, show]);

  const pipClosed = React.useRef<() => void>(() => undefined);
  const pip = usePip("Meeting, MeetingOS", React.useCallback(() => pipClosed.current(), []));
  const { open: openPip, close: closePip } = pip;
  const main = mainPicture(engine.participants, engine.activeSpeakerId);
  const liftable = main.screen?.screen ?? main.person?.camera ?? null;
  const pipReady = pip.kind === "window" || (pip.kind === "video" && liftable !== null);
  const popOut = pipReady && !pip.window && !pip.lifted ? () => void openPip() : null;
  const back = () => {
    closePip();
    window.focus();
    maximise();
  };
  const browser = useBrowserControls({
    micOn: me?.audioEnabled ?? false,
    cameraOn: me?.videoEnabled ?? false,
    toggleMic: () => void toggleMic(),
    toggleCamera: () => void toggleCamera(),
    hangUp: () => void leave(),
    openPip,
    closePip,
  });
  React.useEffect(() => {
    pipClosed.current = browser.pipClosed;
  }, [browser.pipClosed]);

  const covers = surface === "full" && !end;
  React.useLayoutEffect(() => {
    // The page is still there behind the meeting. Keyboard and screen reader shouldn't wander into it.
    const page = covers ? document.querySelector("[data-app-page]") : null;
    if (!page) return;
    page.setAttribute("inert", "");
    // Nor should its scrollbar stand beside the meeting.
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = "hidden";
    return () => {
      page.removeAttribute("inert");
      document.documentElement.style.overflow = overflow;
    };
  }, [covers]);

  /* ── Transcript ───────────────────────────────────────────────────────── */

  /** Whether this person's words may be written down. Asked once per meeting, never assumed. */
  const [consent, setConsent] = React.useState<boolean | null>(null);
  const { tell } = engine;
  const { transcribedBy } = engine;
  const sayLine = React.useCallback((line: SpokenLine) => {
    void fetch(`/api/meetings/${meetingId}/captions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(line), keepalive: line.final }).catch(() => undefined);
  }, [meetingId]);
  useSpeechToText(Boolean(transcribedBy) && consent === true && (me?.audioEnabled ?? false) && engine.status === "connected", sayLine, tell);
  const ask = transcribedBy && consent === null && engine.status === "connected" ? <TranscriptQuestion by={transcribedBy} onAnswer={setConsent} /> : null;

  if (end) return <Leftover engine={engine} onDone={onGone} />;
  const float = {
    title: start.title,
    engine,
    host,
    onAction: act,
    onMinimise: () => show("pill"),
    onChat: () => {
      setPanel("chat");
      maximise();
    },
    onPictureInPicture: popOut,
  };
  return (
    <MeetingPhotos meetingId={meetingId} participants={engine.participants} enabled={!start.isGuest}>
      <RoomAudio sounds={engine.sounds} />
      {pip.kind === "video" ? <PipVideo pip={pip} track={liftable} /> : null}
      {pip.window ? <PipMeeting {...float} target={pip.window} onMinimise={closePip} onMaximise={back} /> : null}
      <div data-meeting-surface={surface}>
        {/* Kept while it is small: what was typed, opened and pinned is still there afterwards. */}
        <React.Activity mode={covers ? "visible" : "hidden"}>
          <LiveRoom
            meetingId={meetingId}
            meetingTitle={start.title}
            hostName={start.hostName}
            engine={engine}
            host={host}
            onAction={act}
            isHost={isHost}
            hasAuthority={start.isHost}
            canShareLink={!start.isGuest}
            panel={panel}
            onPanel={setPanel}
            preferences={preferences}
            onPreferences={setPreferences}
            onDialog={setDialog}
            onMinimise={canMinimise ? minimise : null}
            minimising={minimising}
            blur={blur}
            onPictureInPicture={popOut}
            consent={ask}
          />
        </React.Activity>
        {covers ? null : (
          <FloatingMeeting {...float} pill={surface === "pill" || pip.window !== null || pip.lifted} onExpand={() => { closePip(); show("window"); }} onMaximise={() => { closePip(); maximise(); }} />
        )}
      </div>
      <MeetingDialogs start={start} engine={engine} onAction={act} dialog={covers ? dialog : null} onClose={() => setDialog(null)} onTranscribe={() => setConsent(canTranscribe())} />
    </MeetingPhotos>
  );
}

function TranscriptQuestion({ by, onAnswer }: { by: string; onAnswer: (yes: boolean) => void }) {
  const able = canTranscribe();
  return (
    <div role="alertdialog" aria-label="Transcript" className="max-w-lg rounded-2xl bg-white p-4 text-[13px] leading-5 text-[#14161c] shadow-xl animate-slide-up">
      <p className="font-semibold">{by} started a transcript of this meeting</p>
      <p className="mt-1 text-[#4a4f5c]">
        {able
          ? "May your words be written down too? Your browser turns them into text and may use its maker's speech service for it. The text is saved with the meeting. You can't be heard any differently if you say no."
          : "This browser can't turn speech into text, so your words won't be part of it. You can still read along."}
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={() => onAnswer(false)} className="rounded-lg px-3 py-1.5 font-semibold outline-none hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-[#14161c]">{able ? "Leave my words out" : "OK"}</button>
        {able ? <button type="button" onClick={() => onAnswer(true)} className="rounded-lg bg-[#14161c] px-3 py-1.5 font-semibold text-white outline-none hover:bg-black focus-visible:ring-2 focus-visible:ring-[#14161c] focus-visible:ring-offset-2">Write them down</button> : null}
      </div>
    </div>
  );
}

/** After the meeting: a recording may still have to be saved, wherever the person went. */
function Leftover({ engine, onDone }: { engine: MeetingEngine; onDone: () => void }) {
  const { recording, errors } = engine;
  if (recording === "off" && !errors.recording) return null;
  return (
    <section aria-label="Recording" className="fixed bottom-20 right-4 z-[60] flex w-[min(22rem,calc(100vw-2rem))] items-center gap-3 rounded-2xl border bg-elevated p-4 text-sm shadow-xl animate-card-in md:bottom-4">
      {recording === "off" || recording === "unsaved" ? (
        <>
          <p role="alert" className="min-w-0 flex-1 text-danger-700">{errors.recording}</p>
          {recording === "unsaved" ? <Button size="sm" onClick={() => void engine.uploadRecording()}>Upload again</Button> : <Button size="sm" variant="outline" onClick={onDone}>Close</Button>}
        </>
      ) : (
        <p role="status" className="flex items-center gap-3"><Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />Saving the recording. Keep MeetingOS open.</p>
      )}
    </section>
  );
}
