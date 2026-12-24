"use client";

import * as React from "react";
import { FloatingCall, mainOf, PipCall } from "@/components/communicate/call-float";
import { mergePeople } from "@/components/communicate/call-parts";
import { CallStage } from "@/components/communicate/call-stage";
import { useChat, useChatClient, useWatch } from "@/components/communicate/chat-provider";
import { PipVideo, usePip } from "@/components/live/picture-in-picture";
import { RoomAudio } from "@/components/meetings/video-tile";
import { rememberCall, type CallScreen } from "@/lib/communicate/call-resume";
import { api } from "@/lib/communicate/client";
import type { CallView } from "@/lib/communicate/model";
import { morph } from "@/lib/communicate/motion";
import { ring } from "@/lib/communicate/sounds";
import { useBrowserControls } from "@/lib/live/use-browser-controls";
import { useCallEngine, type CallTicket } from "@/lib/communicate/use-call-engine";

export interface CallStart {
  mic: boolean;
  camera: boolean;
  screen: CallScreen;
}

/** One call, whatever it looks like: the connection stays, only the picture of it changes. */
export function CallRoom({ ticket, start, onOver, onHangUp }: { ticket: CallTicket; start: CallStart; onOver: (reason: string | null) => void; onHangUp: (everybody: boolean) => void }) {
  const client = useChatClient();
  const me = useChat((chat) => chat.me);
  const [call, setCall] = React.useState<CallView>(ticket.call);
  const [screen, setScreen] = React.useState<CallScreen>(start.screen);
  const screenNow = React.useRef(screen);
  const meNow = React.useRef(me);
  const callId = call.id;
  const onLeavingPage = React.useCallback((media: { mic: boolean; camera: boolean }) => {
    if (meNow.current) rememberCall({ callId, me: meNow.current, ...media, screen: screenNow.current });
  }, [callId]);
  const engine = useCallEngine(ticket, start, onOver, onLeavingPage);
  const { phase, toggle } = engine;
  const people = React.useMemo(() => mergePeople(call, engine.people, me), [call, engine.people, me]);
  const others = people.filter((person) => person.live && !person.me);
  useWatch(people.map((person) => person.userId));
  React.useEffect(() => {
    meNow.current = me;
    screenNow.current = screen;
  }, [me, screen]);

  /* ── What the server says ─────────────────────────────────────────────── */

  const someoneAway = people.some((person) => person.status === "joined" && !person.live);
  React.useEffect(() => {
    let active = true;
    const load = async () => {
      const result = await api<CallView>(`calls/${callId}`);
      if (!active) return;
      if (result.ok) {
        setCall(result.data);
        const why = { missed: "Nobody answered.", declined: "The call was declined.", cancelled: null, ended: null }[result.data.status as string];
        if (why !== undefined) onOver(why);
      } else if (result.code === "not-found") onOver("The call has ended.");
    };
    const stop = client.onEvent((event) => event.k === "call" && event.id === callId && void load());
    // News can get lost, and somebody who dropped out is given up when it is asked for.
    const timer = window.setInterval(() => void load(), someoneAway ? 5_000 : 15_000);
    return () => {
      active = false;
      stop();
      window.clearInterval(timer);
    };
  }, [callId, client, onOver, someoneAway]);

  const waiting = call.status === "ringing" && call.startedById === me && others.length === 0;
  React.useEffect(() => (waiting ? ring("outgoing") : undefined), [waiting]);
  const status = phase === "connecting" ? "Connecting…" : phase === "reconnecting" ? "Reconnecting…" : waiting ? "Calling…" : null;

  /* ── Large, small, or in a window of its own ──────────────────────────── */

  const surface = React.useRef<HTMLElement | null>(null);
  const from = React.useRef<DOMRect | null>(null);
  const show = React.useCallback((next: CallScreen) => {
    from.current = document.querySelector("[data-call-surface] section")?.getBoundingClientRect() ?? null;
    setScreen(next);
  }, []);
  React.useLayoutEffect(() => {
    const element = screen === "full" ? surface.current : document.querySelector<HTMLElement>("[data-call-surface] section");
    if (element) morph(element, from.current);
    from.current = null;
  }, [screen]);

  const pipClosed = React.useRef<() => void>(() => undefined);
  const pip = usePip("Call, MeetingOS", React.useCallback(() => pipClosed.current(), []));
  const { open: openPip, close: closePip, kind: pipKind } = pip;
  const main = mainOf(engine, people);
  const liftable = main.screen?.screen ?? main.person?.camera ?? null;
  const pipReady = pipKind === "window" || (pipKind === "video" && liftable !== null);
  const popOut = React.useCallback(async () => {
    // Closing it brings the small window back, not the whole screen.
    if (await openPip()) setScreen("window");
  }, [openPip]);
  const back = () => {
    closePip();
    window.focus();
    show("full");
  };

  const hangUp = React.useCallback((everybody = false) => onHangUp(everybody), [onHangUp]);
  const browser = useBrowserControls({
    micOn: main.self?.audioEnabled ?? false,
    cameraOn: main.self?.videoEnabled ?? false,
    toggleMic: () => void toggle("mic"),
    toggleCamera: () => void toggle("camera"),
    hangUp: () => hangUp(),
    openPip,
    closePip,
  });
  React.useEffect(() => {
    pipClosed.current = browser.pipClosed;
  }, [browser.pipClosed]);

  /* Who came and went, for those who don't see it. */
  const names = others.map((person) => person.name).sort().join("|");
  const [said, setSaid] = React.useState("");
  const before = React.useRef(names);
  React.useEffect(() => {
    const [old, now] = [before.current.split("|").filter(Boolean), names.split("|").filter(Boolean)];
    before.current = names;
    const [came, went] = [now.filter((name) => !old.includes(name)), old.filter((name) => !now.includes(name))];
    if (came.length || went.length) setSaid([came.length ? `${came.join(", ")} joined` : "", went.length ? `${went.join(", ")} left` : ""].filter(Boolean).join(". "));
  }, [names]);

  const covers = screen === "full" && !pip.window;
  React.useLayoutEffect(() => {
    // The page is still there behind the call. Keyboard and screen reader shouldn't wander into it.
    const page = covers ? document.querySelector("[data-app-page]") : null;
    page?.setAttribute("inert", "");
    return () => page?.removeAttribute("inert");
  }, [covers]);

  const props = { call, engine, people, status, waiting, onHangUp: hangUp, onPictureInPicture: pipReady && !pip.window ? () => void popOut() : null };
  return (
    <>
      <RoomAudio sounds={engine.sounds} />
      <p role="status" className="sr-only">{said}</p>
      {pipKind === "video" ? <PipVideo pip={pip} track={liftable} /> : null}
      {pip.window ? <PipCall {...props} target={pip.window} onMinimise={closePip} onMaximise={back} /> : null}
      <div data-call-surface>
        {covers ? (
          <CallStage ref={surface} {...props} onMinimise={() => show("window")} />
        ) : (
          <FloatingCall {...props} pill={screen === "pill" || pip.window !== null || pip.lifted} onExpand={() => { closePip(); show("window"); }} onMinimise={() => show("pill")} onMaximise={() => { closePip(); show("full"); }} />
        )}
      </div>
    </>
  );
}
