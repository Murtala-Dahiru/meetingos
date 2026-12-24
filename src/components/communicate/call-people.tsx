"use client";

import * as React from "react";
import { BellRing, MicOff, MoreHorizontal, SignalLow, UserMinus, VideoOff, X } from "lucide-react";
import { ConnectionQuality } from "livekit-client";
import { stageMenu, type CallPerson } from "@/components/communicate/call-parts";
import { PersonAvatar, useClock } from "@/components/communicate/shared";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/communicate/client";
import { SMALL_CONVERSATION, type CallView, type ConversationDetail } from "@/lib/communicate/model";
import { cn } from "@/lib/utils";

const STATUS: Record<CallPerson["status"], string> = { ringing: "Ringing…", joined: "Connecting…", left: "Left", declined: "Declined", missed: "Didn't answer", removed: "Removed" };

/** Who is in the call, who isn't, and the facts about it. */
export function CallPeople({ call, people, onClose, className }: { call: CallView; people: CallPerson[]; onClose: () => void; className?: string }) {
  const { toast } = useToast();
  const clock = useClock();
  const [others, setOthers] = React.useState<{ id: string; name: string }[]>([]);
  const inside = people.filter((person) => person.live || person.status === "joined");
  const outside = people.filter((person) => !inside.includes(person));
  const { host, kind, conversationId } = call;

  // A channel isn't rung, so its members have no seat until somebody asks them in.
  React.useEffect(() => {
    if (!host || kind !== "channel") return;
    let active = true;
    void api<ConversationDetail>(`conversations/${conversationId}`).then((result) => active && result.ok && result.data.memberCount <= SMALL_CONVERSATION && setOthers(result.data.members.map(({ id, name }) => ({ id, name }))));
    return () => {
      active = false;
    };
  }, [conversationId, host, kind]);

  const act = async (what: "mute" | "remove" | "ring", userId: string) => {
    const result = await api("calls", { body: { do: what, callId: call.id, userId } });
    if (!result.ok) toast({ title: "That didn't work", description: result.message, variant: "danger" });
  };
  const seated = new Set(people.map((person) => person.userId));
  const reachable = [...outside.map((person) => ({ id: person.userId, name: person.name, note: STATUS[person.status], ringing: person.status === "ringing" })), ...others.filter((person) => !seated.has(person.id)).map((person) => ({ ...person, note: "", ringing: false }))];
  const icon = "size-4 shrink-0 text-white/60";
  const small = "flex size-8 shrink-0 items-center justify-center rounded-lg text-white/80 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/90";

  return (
    <aside aria-label="People in this call" className={cn("dark flex min-h-0 flex-col bg-[#171a21] text-white", className)}>
      <div className="flex h-12 shrink-0 items-center gap-2 pl-4 pr-2">
        <h2 className="flex-1 text-body font-semibold">People</h2>
        <button type="button" onClick={onClose} aria-label="Close people" className={small}><X className="size-4" aria-hidden="true" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <h3 className="px-2 pb-1 pt-1 text-caption font-medium text-white/60">In the call, {inside.length}</h3>
        <ul>
          {inside.map((person) => {
            const weak = person.live && (person.live.connectionQuality === ConnectionQuality.Poor || person.live.connectionQuality === ConnectionQuality.Lost);
            return (
              <li key={person.userId} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2">
                <span className={cn("rounded-full transition-shadow duration-(--motion-fast)", person.live?.speaking && "ring-2 ring-[#7c93ff]")}><PersonAvatar id={person.userId} name={person.name} size="sm" presence={false} /></span>
                <span className="min-w-0 flex-1 leading-4">
                  <span className="block truncate text-[13px] font-medium">{person.name}{person.me ? " (you)" : ""}</span>
                  {person.userId === call.startedById || !person.live ? <span className="block truncate text-2xs text-white/60">{!person.live ? "Reconnecting…" : "Started the call"}</span> : null}
                </span>
                {weak ? <SignalLow className="size-4 shrink-0 text-amber-300" aria-label="Weak connection" /> : null}
                {person.live && !person.live.videoEnabled ? <VideoOff className={icon} aria-label="Camera off" /> : null}
                {person.live && !person.live.audioEnabled ? <MicOff className={icon} aria-label="Muted" /> : null}
                {call.host && !person.me ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><button type="button" aria-label={`Options for ${person.name}`} className={small}><MoreHorizontal className="size-4" aria-hidden="true" /></button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className={stageMenu}>
                      <DropdownMenuItem disabled={!person.live?.audioEnabled} onSelect={() => void act("mute", person.userId)}><MicOff aria-hidden="true" />Mute</DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onSelect={() => void act("remove", person.userId)}><UserMinus aria-hidden="true" />Remove from the call</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </li>
            );
          })}
        </ul>
        {reachable.length > 0 ? (
          <>
            <h3 className="px-2 pb-1 pt-4 text-caption font-medium text-white/60">Not in the call</h3>
            <ul>
              {reachable.map((person) => (
                <li key={person.id} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2">
                  <PersonAvatar id={person.id} name={person.name} size="sm" presence={false} className="opacity-70" />
                  <span className="min-w-0 flex-1 leading-4"><span className="block truncate text-[13px] font-medium text-white/80">{person.name}</span>{person.note ? <span className="block text-2xs text-white/60">{person.note}</span> : null}</span>
                  {call.host && !person.ringing ? <button type="button" onClick={() => void act("ring", person.id)} aria-label={`Ring ${person.name}`} className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-caption font-medium text-white/90 outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/90"><BellRing className="size-3.5" aria-hidden="true" />Ring</button> : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <h3 className="px-2 pb-1 pt-4 text-caption font-medium text-white/60">About this call</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-2 text-[13px]">
          <dt className="text-white/60">Type</dt><dd>{call.media === "video" ? "Video call" : "Audio call"}</dd>
          <dt className="text-white/60">Started by</dt><dd className="truncate">{call.startedByName}</dd>
          <dt className="text-white/60">Started at</dt><dd>{clock.time(call.createdAt)}</dd>
        </dl>
      </div>
    </aside>
  );
}
