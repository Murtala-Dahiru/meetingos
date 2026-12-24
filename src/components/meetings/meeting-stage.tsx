"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, MonitorUp } from "lucide-react";
import { MeetingTile } from "@/components/meetings/meeting-people";
import { ScreenTile } from "@/components/meetings/video-tile";
import { tileLimit } from "@/lib/communicate/call-layout";
import { keepOrder, layoutStage, type StageView } from "@/lib/meetings/stage-layout";
import type { EngineParticipant, MeetingEngine } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

/**
 * Everyone's picture and what is presented, each in a place of its own. The
 * pictures stay the same elements whatever the view, so changing it moves
 * them and never interrupts them.
 */

/** Two changes of size this close together are a hand dragging an edge: follow it, don't glide after it. */
const DRAG_MS = 160;

function useStageSize() {
  const ref = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    let last = 0;
    let timer = 0;
    const read = () => {
      const now = performance.now();
      if (now - last < DRAG_MS) {
        element.dataset.dragging = "";
        window.clearTimeout(timer);
        timer = window.setTimeout(() => delete element.dataset.dragging, DRAG_MS);
      }
      last = now;
      setSize((before) => (before.width === element.clientWidth && before.height === element.clientHeight ? before : { width: element.clientWidth, height: element.clientHeight }));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);
  return [ref, size] as const;
}

/** Keeps people in their places, and remembers who spoke last. */
function useOrder(people: EngineParticipant[], firstPage: number): string[] {
  const [memory, setMemory] = React.useState<{ key: string; order: string[]; spoke: ReadonlyMap<string, number>; tick: number }>({ key: "", order: [], spoke: new Map(), tick: 0 });
  const key = `${firstPage}|${people.map((person) => `${person.identity}${person.speaking ? "!" : ""}`).join("|")}`;
  if (key === memory.key) return memory.order;
  const tick = memory.tick + 1;
  const spoke = new Map(memory.spoke);
  for (const person of people) if (person.speaking) spoke.set(person.identity, tick);
  const order = keepOrder(memory.order, people.map((person) => ({ id: person.identity, isLocal: person.isLocal, speaking: person.speaking })), spoke, firstPage);
  setMemory({ key, order, spoke, tick });
  return order;
}

export function MeetingStage({ engine, view, pinned, onPin, hideSelf, sharers, shownSharer, onSharer, document: presented, onPeople, children }: {
  engine: MeetingEngine;
  view: StageView;
  pinned: string | null;
  onPin: (identity: string | null) => void;
  hideSelf: boolean;
  sharers: EngineParticipant[];
  shownSharer: EngineParticipant | null;
  onSharer: (identity: string) => void;
  /** A document or the whiteboard, when no screen is shared. */
  document: React.ReactNode | null;
  onPeople: () => void;
  /** What floats over the pictures. */
  children?: React.ReactNode;
}) {
  const { participants } = engine;
  const [ref, size] = useStageSize();
  const [page, setPage] = React.useState(0);
  const order = useOrder(participants, tileLimit(size.width));
  const self = participants.find((person) => person.isLocal)?.identity ?? null;
  const has = (identity: string | null): identity is string => identity !== null && participants.some((person) => person.identity === identity);
  const main = has(pinned) ? pinned : has(engine.activeSpeakerId) ? engine.activeSpeakerId : (participants.find((person) => !person.isLocal)?.identity ?? null);
  const ids = hideSelf && participants.length > 1 ? order.filter((id) => id !== self) : order;
  const content = shownSharer !== null || presented !== null;
  const layout = layoutStage({ ...size, ids, self: hideSelf ? null : self, main, view: has(pinned) ? "speaker" : view, content, page });
  if (page !== layout.page && size.width > 0) setPage(layout.page);
  const places = new Map(layout.tiles.map((tile) => [tile.id, tile]));
  const glide = "absolute left-0 top-0 transition-[transform,width,height] duration-(--motion-panel) ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none";
  const at = (box: { x: number; y: number; width: number; height: number }): React.CSSProperties => ({ width: box.width, height: box.height, transform: `translate(${box.x}px, ${box.y}px)` });
  const canPin = participants.length > 2 && !content;

  return (
    <div ref={ref} className="relative min-h-0 min-w-0 flex-1 data-dragging:[&>*]:transition-none">
      {layout.content ? (
        <div className={cn(glide, "flex animate-fade-in flex-col gap-2")} style={at(layout.content)}>
          {shownSharer && sharers.length > 1 ? (
            <div role="tablist" aria-label="Shared screens" className="flex shrink-0 gap-1 overflow-x-auto">
              {sharers.map((person) => (
                <button key={person.identity} type="button" role="tab" aria-selected={person === shownSharer} onClick={() => onSharer(person.identity)} className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-white/75 outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/90 aria-selected:bg-white/15 aria-selected:text-white max-md:h-10">
                  <MonitorUp className="size-3.5" aria-hidden="true" />{person.isLocal ? "Your screen" : person.name}
                </button>
              ))}
            </div>
          ) : null}
          {shownSharer ? <ScreenTile key={shownSharer.identity} participant={shownSharer} onStop={() => void engine.stopShare()} /> : presented}
        </div>
      ) : null}
      {/* Always in the order people came: moving a video in the document would stop it. */}
      {participants.map((person) => {
        const place = places.get(person.identity);
        if (!place) return null;
        return (
          <MeetingTile
            key={person.identity}
            participant={person}
            pinned={pinned === person.identity}
            onTogglePin={canPin ? () => onPin(pinned === person.identity ? null : person.identity) : undefined}
            caption={place.role !== "self"}
            style={at(place)}
            className={cn("!absolute left-0 top-0 !transition-[transform,width,height,box-shadow] !duration-(--motion-panel) ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:!transition-none", place.role === "self" && "z-10 shadow-xl")}
          />
        );
      })}
      {layout.pages > 1 ? (
        <>
          <PageButton side="left" disabled={layout.page === 0} onClick={() => setPage(layout.page - 1)} />
          <PageButton side="right" disabled={layout.page === layout.pages - 1} onClick={() => setPage(layout.page + 1)} />
          <p className="absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded-lg bg-black/60 px-2.5 py-1 text-xs font-medium tabular-nums" role="status">Page {layout.page + 1} of {layout.pages}</p>
        </>
      ) : layout.hidden > 0 ? (
        <button type="button" onClick={onPeople} className="absolute bottom-2 right-2 z-10 rounded-lg bg-black/70 px-2.5 py-1 text-xs font-medium outline-none hover:bg-black/85 focus-visible:ring-2 focus-visible:ring-white/90">{layout.hidden} more</button>
      ) : null}
      {children}
    </div>
  );
}

function PageButton({ side, disabled, onClick }: { side: "left" | "right"; disabled: boolean; onClick: () => void }) {
  if (disabled) return null;
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button type="button" onClick={onClick} aria-label={side === "left" ? "Previous people" : "More people"} className={cn("absolute top-1/2 z-10 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/65 text-white outline-none transition-colors hover:bg-black/85 focus-visible:ring-2 focus-visible:ring-white/90", side === "left" ? "left-2" : "right-2")}>
      <Icon className="size-5" aria-hidden="true" />
    </button>
  );
}

/** What is being said, for those who can't hear it or want to read along. */
export function Captions({ engine }: { engine: MeetingEngine }) {
  if (engine.captions.length === 0) return null;
  return (
    <div aria-label="Captions" role="log" className="pointer-events-none w-full max-w-3xl space-y-0.5 rounded-xl bg-black/75 px-4 py-2.5 text-[15px] leading-6">
      {engine.captions.slice(-3).map((line) => (
        <p key={line.id}><span className="font-semibold text-white/70">{line.name}: </span>{line.text}</p>
      ))}
    </div>
  );
}
