"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { Phone, PhoneOff, Video } from "lucide-react";
import { useChat, useChatClient, useWatch } from "@/components/communicate/chat-provider";
import { Avatar } from "@/components/ui/avatar";
import { useToast } from "@/components/ui/toast";
import { onSignOut } from "@/lib/communicate/before-sign-out";
import { takeCall } from "@/lib/communicate/call-resume";
import { api } from "@/lib/communicate/client";
import type { CallMedia, CallView } from "@/lib/communicate/model";
import { ring } from "@/lib/communicate/sounds";
import type { CallTicket } from "@/lib/communicate/use-call-engine";
import { useCallElsewhere } from "@/lib/communicate/use-call-tabs";
import type { CallStart } from "@/components/communicate/call-room";
import { meetingIsOver, runningMeeting, useRunningMeeting } from "@/lib/meetings/running";
import { isJoinPath } from "@/lib/meetings/join";
import { cn } from "@/lib/utils";

/**
 * Calls live above the pages: they ring wherever the person is, and go on
 * while they look something up elsewhere.
 */

const loadRoom = () => import("@/components/communicate/call-room").then((module) => module.CallRoom);
const CallRoom = dynamic(loadRoom, { ssr: false });

interface Running {
  ticket: CallTicket;
  start: CallStart;
}
interface Calls {
  /** The call this window is in. */
  current: CallView | null;
  /** The call another tab of this browser is in. */
  elsewhere: string | null;
  busy: boolean;
  start: (conversationId: string, media: CallMedia) => Promise<void>;
  join: (callId: string, video?: boolean) => Promise<void>;
  /** Leaves the call, for example to go into a meeting. */
  leave: () => void;
}
const CallContext = React.createContext<Calls>({ current: null, elsewhere: null, busy: false, start: async () => undefined, join: async () => undefined, leave: () => undefined });
export const useCalls = () => React.useContext(CallContext);

/** The others shouldn't be left with a call that looks alive because one request got lost. */
async function sayGoodbye(what: "leave" | "end", callId: string) {
  for (const wait of [1_000, 4_000, 15_000, 0]) {
    const result = await api("calls", { body: { do: what, callId } });
    if (result.ok || !wait || result.code === "not-found" || result.code === "forbidden") return;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

const startWith = (video: boolean): CallStart => ({ mic: true, camera: video, screen: video ? "full" : "window" });

export function CallProvider({ children }: { children: React.ReactNode }) {
  const client = useChatClient();
  const me = useChat((chat) => chat.me);
  const { toast } = useToast();
  const [running, setRunning] = React.useState<Running | null>(null);
  const [busy, setBusy] = React.useState(false);
  const now = React.useRef<Running | null>(null);
  const callId = running?.ticket.call.id ?? null;
  const elsewhere = useCallElsewhere(me, callId);
  const put = React.useCallback((next: Running | null) => {
    now.current = next;
    setRunning(next);
  }, []);

  const enter = React.useCallback(
    async (body: { do: "start"; conversationId: string; media: CallMedia } | { do: "join"; callId: string }, start: CallStart, quietly = false) => {
      if (now.current) {
        if ("callId" in body && body.callId === now.current.ticket.call.id) return;
        return toast({ title: "You're already in a call", description: "Leave it first.", variant: "info" });
      }
      if (runningMeeting()) return toast({ title: "You're in a meeting", description: "Leave it before you go into a call.", variant: "info" });
      setBusy(true);
      void loadRoom();
      const result = await api<CallTicket>("calls", { body });
      setBusy(false);
      if (!result.ok) {
        if ("callId" in body) client.stopRinging(body.callId);
        return toast({ title: quietly ? "The call ended while the page was loading" : "Couldn't join the call", description: quietly ? undefined : result.message, variant: quietly ? "info" : "danger" });
      }
      client.stopRinging(result.data.call.id);
      if (runningMeeting()) {
        // Went into a meeting while this was on its way.
        void sayGoodbye("leave", result.data.call.id);
        return toast({ title: "You're in a meeting", description: "Leave it before you go into a call.", variant: "info" });
      }
      put({ ticket: result.data, start });
    },
    [client, put, toast],
  );
  const start = React.useCallback((conversationId: string, media: CallMedia) => enter({ do: "start", conversationId, media }, startWith(media === "video")), [enter]);
  const over = React.useCallback(
    (reason: string | null) => {
      put(null);
      if (reason) toast({ title: reason, variant: "info" });
    },
    [put, toast],
  );
  const hangUp = React.useCallback(
    (everybody: boolean) => {
      if (!now.current) return;
      void sayGoodbye(everybody ? "end" : "leave", now.current.ticket.call.id);
      put(null);
    },
    [put],
  );
  const join = React.useCallback((id: string, video = false) => enter({ do: "join", callId: id }, startWith(video)), [enter]);
  /** Answers another call: the current one goes on without this person. */
  const change = React.useCallback(async (id: string, video: boolean) => {
    const meeting = runningMeeting();
    if (meeting?.recording) return toast({ title: "You're recording the meeting", description: "Stop the recording before you leave.", variant: "info" });
    meeting?.leave();
    hangUp(false);
    await meetingIsOver();
    await enter({ do: "join", callId: id }, startWith(video));
  }, [enter, hangUp, toast]);

  // The page was reloaded in the middle of a call: go back in, as it was.
  const looked = React.useRef(false);
  React.useEffect(() => {
    if (!me || looked.current) return;
    looked.current = true;
    const memory = takeCall(me);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- goes back into the call after mount
    if (memory) void enter({ do: "join", callId: memory.callId }, { mic: memory.mic, camera: memory.camera, screen: memory.screen }, true);
  }, [enter, me]);
  React.useEffect(
    () =>
      onSignOut(async () => {
        const call = now.current?.ticket.call.id;
        if (!call) return;
        put(null);
        await api("calls", { body: { do: "leave", callId: call } });
      }),
    [put],
  );

  const inMeeting = useRunningMeeting() !== null;
  const value = React.useMemo(() => ({ current: running?.ticket.call ?? null, elsewhere, busy, start, join, leave: () => hangUp(false) }), [busy, elsewhere, hangUp, join, running, start]);
  return (
    <CallContext.Provider value={value}>
      {children}
      {running ? <CallRoom key={running.ticket.call.id} ticket={running.ticket} start={running.start} onOver={over} onHangUp={hangUp} /> : null}
      <Ringing inCall={running !== null || inMeeting} quiet={elsewhere !== null} busy={busy} onJoin={running || inMeeting ? change : join} />
    </CallContext.Provider>
  );
}

const LEAVE_MS = 140;

function Ringing({ inCall, quiet, busy, onJoin }: { inCall: boolean; quiet: boolean; busy: boolean; onJoin: (callId: string, video: boolean) => Promise<void> }) {
  const client = useChatClient();
  const calls = useChat((chat) => chat.ringing);
  const call = calls[0];
  // No tune on top of a conversation that is already going on.
  const talking = isJoinPath(usePathname()) || inCall || quiet;
  const callId = call?.id;
  React.useEffect(() => (callId && !talking ? ring("incoming") : undefined), [callId, talking]);
  React.useEffect(() => {
    if (!callId) return;
    // So that answering takes no longer than it must.
    void loadRoom();
    // If the news of its end got lost, ask.
    const timer = window.setInterval(async () => {
      const now = await api<CallView>(`calls/${callId}`);
      const me = client.get().me;
      if (now.ok ? !["ringing", "active"].includes(now.data.status) || !now.data.participants.some((person) => person.userId === me && person.status === "ringing") : now.code !== "network") client.stopRinging(callId);
    }, 8_000);
    return () => window.clearInterval(timer);
  }, [callId, client]);

  // Stays a moment longer, to go away instead of vanishing.
  const [shown, setShown] = React.useState<CallView | null>(null);
  if (call && shown?.id !== call.id) setShown(call);
  React.useEffect(() => {
    if (call || !shown) return;
    const timer = window.setTimeout(() => setShown(null), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [call, shown]);
  const card = call ?? shown;
  return card ? <RingingCard key={card.id} call={card} leaving={!call} more={Math.max(0, calls.length - 1)} inCall={inCall} busy={busy} onJoin={onJoin} onDecline={() => {
    client.stopRinging(card.id);
    void api("calls", { body: { do: "decline", callId: card.id } });
  }} /> : null;
}

function RingingCard({ call, leaving, more, inCall, busy, onJoin, onDecline }: { call: CallView; leaving: boolean; more: number; inCall: boolean; busy: boolean; onJoin: (callId: string, video: boolean) => Promise<void>; onDecline: () => void }) {
  const caller = call.startedById;
  const photo = useChat((chat) => (caller ? chat.presence[caller]?.photo : null));
  useWatch(caller ? [caller] : []);
  const video = call.media === "video";
  const answer = "inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full px-3 text-[13px] font-semibold outline-none transition-[background-color,transform] duration-(--motion-fast) active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-brand-500/70 focus-visible:ring-offset-2 focus-visible:ring-offset-elevated disabled:opacity-60 [&_svg]:size-4 [&_svg]:shrink-0";
  // What the caller chose comes first; the other way of answering stays possible.
  const ways = [
    { video: true, icon: Video, label: inCall ? "Leave and answer" : "Video", name: "Answer with video" },
    { video: false, icon: Phone, label: inCall && !video ? "Leave and answer" : "Audio", name: "Answer with audio" },
  ].sort((a, b) => Number(b.video === video) - Number(a.video === video)).slice(0, inCall ? 1 : 2);
  return (
    <section role="alertdialog" aria-label={`Call from ${call.startedByName}`} aria-hidden={leaving || undefined} className={cn("fixed inset-x-3 top-3 z-[60] rounded-2xl border bg-elevated p-4 shadow-xl sm:left-auto sm:right-4 sm:w-[372px]", leaving ? "pointer-events-none animate-card-out" : "animate-card-in")}>
      <div className="flex items-center gap-3.5">
        <span className="relative flex shrink-0">
          {leaving ? null : <span aria-hidden="true" className="absolute inset-0 rounded-full bg-success-500/50 animate-calling" />}
          <Avatar name={call.startedByName} src={photo ?? undefined} className="size-14 text-lg" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-subtitle font-semibold">{call.startedByName}</p>
          <p role="status" className="flex items-center gap-1.5 truncate text-[13px] text-muted-foreground">{video ? <Video className="size-3.5 shrink-0" aria-hidden="true" /> : <Phone className="size-3.5 shrink-0" aria-hidden="true" />}<span className="truncate">{video ? "Video call" : "Audio call"}{call.title !== call.startedByName ? `, ${call.title}` : ""}</span></p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onDecline} disabled={leaving} className={cn(answer, "bg-surface-strong text-danger-700 hover:bg-danger-100")}><PhoneOff aria-hidden="true" />Decline</button>
        {ways.map((way, index) => <button key={way.name} type="button" disabled={busy || leaving} onClick={() => void onJoin(call.id, way.video)} aria-label={inCall ? `Leave and ${way.name.toLowerCase()}` : way.name} className={cn(answer, "whitespace-nowrap", index === 0 ? "bg-success-700 text-white hover:brightness-110 dark:text-[#0f2419]" : "bg-success-50 text-success-700 hover:bg-success-100")}><way.icon aria-hidden="true" />{way.label}</button>)}
      </div>
      {more > 0 ? <p className="mt-3 text-center text-caption text-muted-foreground">{more === 1 ? "One more call is waiting" : `${more} more calls are waiting`}</p> : null}
    </section>
  );
}
