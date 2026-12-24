"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account-context";
import { onSignOut } from "@/lib/communicate/before-sign-out";
import { keepForReload, takeAfterReload } from "@/lib/live/reload-memory";
import { askForSeat, isJoinPath, joinPath } from "@/lib/meetings/join";
import { setRunningMeeting } from "@/lib/meetings/running";
import type { MediaChoice, MeetingJoinInfo } from "@/lib/meetings/use-meeting-engine";

/**
 * A live meeting lives above the pages. The join page only opens it; after
 * that the connection, the microphone, the camera and a shared screen stay
 * as they are while the person reads a message or looks at the calendar.
 */

export const loadMeetingSession = () => import("@/components/meetings/meeting-session").then((module) => module.MeetingSession);
const MeetingSession = dynamic(loadMeetingSession, { ssr: false });

/** The whole screen, a window in a corner, or a small bar. */
export type MeetingSurface = "full" | "window" | "pill";

export interface MeetingStart {
  /** The id in the address of its join page. */
  meetingId: string;
  /** The secret of the link in its address, for whoever came by one. */
  link?: string;
  title: string;
  hostName: string;
  /** The organizer or an administrator. */
  isHost: boolean;
  isGuest: boolean;
  displayName: string;
  /** Only kept in memory, for coming back after a long interruption. */
  passcode?: string;
  join: MeetingJoinInfo;
  media: MediaChoice;
  surface: MeetingSurface;
}

export type MeetingEnd = "left" | "ended" | "kicked" | "replaced" | "failed";
export interface MeetingOver {
  meetingId: string;
  kind: MeetingEnd;
  message: string | null;
}

interface Meetings {
  current: { meetingId: string; title: string } | null;
  /** Going back into this meeting after a reload. */
  resuming: string | null;
  /** How the last meeting ended, until somebody joins again. */
  over: MeetingOver | null;
  enter: (start: MeetingStart) => void;
  forget: () => void;
}
const MeetingContext = React.createContext<Meetings>({ current: null, resuming: null, over: null, enter: () => undefined, forget: () => undefined });
export const useMeetings = () => React.useContext(MeetingContext);

const MEMORY = "meetingos.meeting.resume";
type Memory = Omit<MeetingStart, "join" | "passcode"> & { me: string; /** The page that was open. */ path: string };
/** Guests have no account; their place is kept by a cookie of this browser. */
const GUEST = "guest";

interface Session {
  key: number;
  start: MeetingStart;
}

export function MeetingProvider({ children }: { children: React.ReactNode }) {
  const me = useAccount()?.id ?? GUEST;
  const { toast } = useToast();
  const pathname = usePathname();
  const [sessions, setSessions] = React.useState<Session[]>([]);
  /** The session people see. An older one may still be saving its recording. */
  const [active, setActive] = React.useState<number | null>(null);
  const [resuming, setResuming] = React.useState<string | null>(null);
  const [over, setOver] = React.useState<MeetingOver | null>(null);
  const count = React.useRef(0);
  const activeNow = React.useRef<number | null>(null);

  /** Where to go when the meeting becomes a small window: back to what the person was doing. */
  const before = React.useRef("/meetings");
  const pathNow = React.useRef(pathname);
  React.useEffect(() => {
    pathNow.current = pathname;
    if (!isJoinPath(pathname)) before.current = `${window.location.pathname}${window.location.search}`;
  }, [pathname]);

  const enter = React.useCallback((start: MeetingStart) => {
    count.current += 1;
    const key = count.current;
    setOver(null);
    // The meeting before is left as it goes away. One that is over may still be saving its recording.
    const previous = activeNow.current;
    setSessions((current) => [...current.filter((session) => session.key !== previous), { key, start }]);
    activeNow.current = key;
    setActive(key);
  }, []);

  const ended = React.useCallback(
    (key: number, start: MeetingStart, kind: MeetingEnd, message: string | null) => {
      if (activeNow.current === key) activeNow.current = null;
      setActive((current) => (current === key ? null : current));
      setOver({ meetingId: start.meetingId, kind, message });
      // The join page says it itself.
      if (pathNow.current === joinPath(start)) return;
      const words: Record<MeetingEnd, string> = {
        left: `You left “${start.title}”`,
        ended: `“${start.title}” has ended`,
        kicked: `You were removed from “${start.title}”`,
        replaced: "The meeting goes on in another window",
        failed: `The connection to “${start.title}” was lost`,
      };
      toast({ title: words[kind], description: message ?? undefined, variant: kind === "failed" ? "danger" : "info" });
    },
    [toast],
  );
  const gone = React.useCallback((key: number) => setSessions((current) => current.filter((session) => session.key !== key)), []);

  /** As the page goes: enough to come back after a reload. The passcode is not written down. */
  const leavingPage = React.useCallback(
    (start: MeetingStart, media: MediaChoice, surface: MeetingSurface) => {
      const { meetingId, link, title, hostName, isHost, isGuest, displayName } = start;
      const memory: Memory = { me, meetingId, link, title, hostName, isHost, isGuest, displayName, media, surface, path: pathNow.current };
      keepForReload(MEMORY, memory);
    },
    [me],
  );
  const looked = React.useRef(false);
  React.useEffect(() => {
    if (looked.current) return;
    looked.current = true;
    const memory = takeAfterReload<Memory>(MEMORY, me);
    if (!memory) return;
    // Another meeting was opened in this tab: that is what the person wants now.
    if (isJoinPath(pathNow.current) && pathNow.current !== joinPath(memory)) return;
    setResuming(memory.meetingId);
    void loadMeetingSession();
    // Calls have to know already now, and may take over.
    let wanted = true;
    setRunningMeeting({
      meetingId: memory.meetingId,
      title: memory.title,
      recording: false,
      leave: () => {
        wanted = false;
        setRunningMeeting(null);
      },
    });
    void askForSeat({ meetingId: memory.meetingId, link: memory.link, displayName: memory.displayName }).then((answer) => {
      setResuming(null);
      if (!wanted) {
        // The seat was given meanwhile; nobody will sit on it.
        if (answer.kind === "seat") navigator.sendBeacon(`/api/meetings/${memory.meetingId}/state`);
        return;
      }
      if (answer.kind !== "seat") return setRunningMeeting(null);
      const onItsPage = pathNow.current === joinPath(memory);
      // Whoever went to another page wants to see that page.
      const elsewhere = memory.surface === "full" && pathNow.current !== memory.path;
      enter({ ...memory, join: answer.join, surface: onItsPage ? "full" : elsewhere ? "window" : memory.surface });
    });
  }, [enter, me]);

  const current = sessions.find((session) => session.key === active) ?? null;
  React.useEffect(() => onSignOut(() => setSessions([])), []);

  const value = React.useMemo<Meetings>(
    () => ({
      current: current ? { meetingId: current.start.meetingId, title: current.start.title } : null,
      resuming,
      over,
      enter,
      forget: () => setOver(null),
    }),
    [current, enter, over, resuming],
  );
  return (
    <MeetingContext.Provider value={value}>
      {children}
      {sessions.map(({ key, start }) => (
        <MeetingSession
          key={key}
          start={start}
          before={before}
          onOver={(kind, message) => ended(key, start, kind, message)}
          onGone={() => gone(key)}
          onLeavingPage={(media, surface) => leavingPage(start, media, surface)}
        />
      ))}
    </MeetingContext.Provider>
  );
}
