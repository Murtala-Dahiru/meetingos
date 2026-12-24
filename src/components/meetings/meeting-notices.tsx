"use client";

import * as React from "react";
import { DoorOpen, Hand, Loader2, MicOff, SignalLow, Volume2, X, type LucideIcon } from "lucide-react";
import { ConnectionQuality } from "livekit-client";
import { useMicLevel, type Look } from "@/components/communicate/call-parts";
import type { EngineParticipant, MeetingEngine } from "@/lib/meetings/use-meeting-engine";
import type { HostActionFn, HostInfo } from "@/lib/meetings/use-host-controls";
import { cn } from "@/lib/utils";

interface Notice {
  key: string;
  icon?: LucideIcon;
  text: string;
  urgent?: boolean;
  action?: { label: string; run: () => void };
  close?: () => void;
}

/** What the person should know now. Everything can be answered where it is shown. */
export function MeetingNotices({ engine, self, host, onAction, look, limit = 2, className }: {
  engine: MeetingEngine;
  self: EngineParticipant | undefined;
  host: HostInfo | null;
  onAction: HostActionFn;
  look: Look;
  limit?: number;
  className?: string;
}) {
  const { controls, notice } = engine;
  const muted = self !== undefined && !self.audioEnabled;
  const talking = useMicLevel(muted ? controls.microphone : null, true, () => undefined);
  const [asideWaiting, setAsideWaiting] = React.useState("");
  const [asideWeak, setAsideWeak] = React.useState(false);
  const weak = self?.connectionQuality === ConnectionQuality.Poor && !controls.saving && !self.screenEnabled;
  if (!weak && asideWeak) setAsideWeak(false);

  const waiting = host?.waiting ?? [];
  const waitingKey = waiting.map((person) => person.id).join();
  const first = waiting[0];
  const notices: (Notice | false | null | undefined)[] = [
    engine.status === "reconnecting" && { key: "reconnecting", icon: Loader2, text: "Connection lost. Reconnecting…" },
    controls.soundBlocked && { key: "sound", icon: Volume2, text: "The browser is holding back the sound.", action: { label: "Turn on sound", run: () => void engine.startSound() } },
    engine.recording === "unsaved" && { key: "unsaved", urgent: true, text: engine.errors.recording ?? "The recording isn't saved yet.", action: { label: "Upload again", run: () => void engine.uploadRecording() } },
    engine.recording === "saving" && { key: "saving", icon: Loader2, text: "Saving the recording. Keep MeetingOS open." },
    engine.recording === "starting" && { key: "starting", icon: Loader2, text: "Starting the recording…" },
    controls.problem && engine.recording !== "unsaved" ? { key: "problem", urgent: true, text: controls.problem, close: controls.dismissProblem } : false,
    notice && { key: `notice-${notice.id}`, icon: notice.action === "unmute" ? MicOff : undefined, text: notice.text, close: engine.dismissNotice, action: notice.action === "unmute" && muted ? { label: "Unmute", run: () => { engine.dismissNotice(); void engine.setMic(true); } } : undefined },
    first && waitingKey !== asideWaiting && {
      key: "waiting",
      icon: DoorOpen,
      text: waiting.length === 1 ? `${first.name} is waiting to join.` : `${waiting.length} people are waiting to join.`,
      action: { label: waiting.length === 1 ? "Admit" : "Admit all", run: () => (waiting.length === 1 ? onAction("admit", { admissionId: first.id }) : onAction("admit-all")) },
      close: () => setAsideWaiting(waitingKey),
    },
    talking && { key: "talking", icon: MicOff, text: "You're muted, nobody hears you.", action: { label: "Unmute", run: () => void engine.setMic(true) } },
    controls.offer && { key: "offer", text: `${controls.offer.label} connected.`, action: { label: "Use it", run: () => void controls.takeOffer() }, close: controls.dismissOffer },
    weak && !asideWeak && { key: "weak", icon: SignalLow, text: "Your connection is weak.", action: { label: "Hide others' video", run: () => controls.saveData(true) }, close: () => setAsideWeak(true) },
  ];
  const shown = notices.filter((item): item is Notice => Boolean(item)).slice(0, limit);
  if (shown.length === 0) return null;
  return (
    <div className={cn("flex flex-col items-center gap-2", className)}>
      {shown.map(({ key, icon: Icon, text, urgent, action, close }) => (
        <div
          key={key}
          role={urgent ? "alert" : "status"}
          className={cn(
            "pointer-events-auto flex max-w-full items-center gap-2.5 rounded-xl py-2 pl-3 pr-2 text-[13px] leading-5 animate-slide-up",
            look === "stage" ? "bg-[#2a2e38] text-white shadow-lg ring-1 ring-white/10" : "w-full bg-surface-strong text-foreground",
          )}
        >
          {Icon ? <Icon className={cn("size-4 shrink-0", Icon === Loader2 && "animate-spin")} aria-hidden="true" /> : null}
          <p className="min-w-0 flex-1">{text}</p>
          {action ? (
            <button type="button" onClick={action.run} className={cn("shrink-0 rounded-lg px-2.5 py-1 font-semibold outline-none focus-visible:ring-2", look === "stage" ? "bg-white text-[#14161c] hover:bg-white/90 focus-visible:ring-white/90" : "bg-ink text-ink-foreground hover:bg-ink-hover focus-visible:ring-brand-500/70")}>
              {action.label}
            </button>
          ) : null}
          {close ? (
            <button type="button" onClick={close} aria-label="Dismiss" className="shrink-0 rounded-md p-1 opacity-80 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-current">
              <X className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Who came, went, presents or raised a hand. Small, and gone by itself. */
export function MeetingNews({ engine }: { engine: MeetingEngine }) {
  const latest = engine.news.slice(-2);
  return (
    <div className="flex flex-col items-start gap-1.5" role="status" aria-label="What just happened">
      {latest.map((item) => (
        <p key={item.id} className="max-w-64 truncate rounded-lg bg-[#1a1d24]/90 px-2.5 py-1 text-xs font-medium text-white/85 ring-1 ring-white/10 animate-slide-up">{item.text}</p>
      ))}
    </div>
  );
}

/** Raised hands, in the order they went up. */
export function HandQueue({ participants, onOpen }: { participants: EngineParticipant[]; onOpen: () => void }) {
  const hands = participants.filter((person) => person.handRaisedAt).sort((a, b) => a.handRaisedAt! - b.handRaisedAt!);
  const others = hands.filter((person) => !person.isLocal);
  if (others.length === 0) return null;
  return (
    <button type="button" onClick={onOpen} className="flex max-w-64 items-center gap-1.5 rounded-lg bg-[#1a1d24]/90 px-2.5 py-1 text-xs font-medium text-white ring-1 ring-white/10 outline-none animate-slide-up hover:bg-[#2a2e38] focus-visible:ring-2 focus-visible:ring-white/90">
      <Hand className="size-3.5 shrink-0 text-amber-300" aria-hidden="true" />
      <span className="truncate">{others[0]!.name}{others.length > 1 ? ` and ${others.length - 1} more` : ""} raised {others.length > 1 ? "their hands" : "a hand"}</span>
    </button>
  );
}
