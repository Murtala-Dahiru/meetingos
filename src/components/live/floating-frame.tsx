"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { GripHorizontal } from "lucide-react";
import { cornerByKey, cornerPosition, nearestCorner, type Corner, type Insets } from "@/lib/communicate/call-layout";
import { calm, MOTION } from "@/lib/communicate/motion";
import { cn } from "@/lib/utils";

/**
 * A small window over the page, for a call or a meeting that goes on. It
 * sits in a corner, can be thrown into another one, and keeps clear of
 * whatever says `data-call-avoid`.
 */

const EDGE = 12;
const CORNERS: Corner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

function read<T>(key: string, parse: (raw: string) => T | null, otherwise: T): T {
  try {
    const raw = localStorage.getItem(key);
    return (raw === null ? null : parse(raw)) ?? otherwise;
  } catch {
    return otherwise;
  }
}
function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Only for now, then.
  }
}

/** Room for what must stay reachable: whatever says so with `data-call-avoid`. */
function insetsNow(): Insets {
  const insets: Insets = { top: EDGE, right: EDGE, bottom: EDGE, left: EDGE };
  for (const element of document.querySelectorAll<HTMLElement>("[data-call-avoid]")) {
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    if (element.dataset.callAvoid === "top") insets.top = Math.max(insets.top, box.bottom + 8);
    if (element.dataset.callAvoid === "bottom") insets.bottom = Math.max(insets.bottom, window.innerHeight - box.top + 8);
  }
  // A keyboard on a small screen leaves little: then the edge has to do.
  if (insets.top + insets.bottom > window.innerHeight - 160) insets.bottom = EDGE;
  return insets;
}

export interface FloatingFrameProps {
  label: string;
  /** Where the corner is remembered on this device. */
  storage: string;
  pill: boolean;
  /** Lets the person choose the width, within these limits. */
  resize?: { min: number; max: number; initial: number };
  className?: string;
  /** Gets the grip that moves the window with the keyboard. */
  children: (grip: React.ReactNode) => React.ReactNode;
}

export function FloatingFrame({ label, storage, pill, resize, className, children }: FloatingFrameProps) {
  const [corner, setCornerNow] = React.useState<Corner>(() => read(`${storage}.corner`, (raw) => (CORNERS.includes(raw as Corner) ? (raw as Corner) : null), "bottom-right"));
  const setCorner = (next: Corner) => {
    setCornerNow(next);
    write(`${storage}.corner`, next);
  };
  const limit = (width: number) => (resize ? Math.round(Math.min(resize.max, Math.max(resize.min, width))) : 0);
  const [width, setWidth] = React.useState(() => (resize ? limit(read(`${storage}.width`, (raw) => Number(raw) || null, resize.initial)) : 0));
  const box = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ id: number; startX: number; startY: number; x: number; y: number; lastX: number; lastY: number; at: number; speedX: number; speedY: number; moved: boolean } | null>(null);
  const sizing = React.useRef<{ id: number; startX: number; width: number } | null>(null);
  const placed = React.useRef(false);
  const pathname = usePathname();

  /** Puts the window into its corner; the first time without a flight across the screen. */
  const settle = React.useCallback((animated: boolean) => {
    const element = box.current;
    if (!element || drag.current?.moved) return;
    const { x, y } = cornerPosition(corner, { width: element.offsetWidth, height: element.offsetHeight }, { width: document.documentElement.clientWidth, height: window.innerHeight }, insetsNow());
    const next = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    if (element.style.transform === next) return;
    element.style.transition = animated && !calm() ? `transform ${MOTION.panel}ms ${MOTION.easing}` : "none";
    element.style.transform = next;
    element.style.visibility = "visible";
  }, [corner]);

  React.useLayoutEffect(() => {
    settle(placed.current);
    placed.current = true;
    const move = () => settle(true);
    const observer = new ResizeObserver(() => settle(false));
    if (box.current) observer.observe(box.current);
    window.addEventListener("resize", move);
    // Text fields grow and bars come and go; looking now and then is enough.
    const timer = window.setInterval(move, 700);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", move);
      window.clearInterval(timer);
    };
  }, [pathname, pill, settle]);

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button:not([data-grip]),a,input,[role=menu]")) return;
    // A menu of this window is drawn elsewhere, but its events arrive here.
    if (!event.currentTarget.contains(event.target as Node)) return;
    const at = new DOMMatrixReadOnly(getComputedStyle(event.currentTarget).transform);
    drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: at.m41, y: at.m42, lastX: event.clientX, lastY: event.clientY, at: event.timeStamp, speedX: 0, speedY: 0, moved: false };
  }
  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const move = drag.current;
    const element = box.current;
    if (!move || !element || move.id !== event.pointerId) return;
    const [byX, byY] = [event.clientX - move.startX, event.clientY - move.startY];
    if (!move.moved) {
      if (Math.hypot(byX, byY) < 5) return;
      move.moved = true;
      element.setPointerCapture(event.pointerId);
      element.style.transition = "none";
    }
    const passed = Math.max(1, event.timeStamp - move.at);
    Object.assign(move, { speedX: (event.clientX - move.lastX) / passed, speedY: (event.clientY - move.lastY) / passed, lastX: event.clientX, lastY: event.clientY, at: event.timeStamp });
    const x = Math.min(document.documentElement.clientWidth - 48, Math.max(48 - element.offsetWidth, move.x + byX));
    const y = Math.min(window.innerHeight - 48, Math.max(0, move.y + byY));
    element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }
  function onPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const move = drag.current;
    const element = box.current;
    drag.current = null;
    if (!move?.moved || !element) return;
    const at = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    // Held still before letting go: no more speed.
    const still = event.timeStamp - move.at > 80;
    const next = nearestCorner({ x: at.m41, y: at.m42 }, still ? { x: 0, y: 0 } : { x: move.speedX, y: move.speedY }, { width: element.offsetWidth, height: element.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
    if (next === corner) settle(true);
    else setCorner(next);
  }
  function onGripKey(event: React.KeyboardEvent) {
    const next = cornerByKey(corner, event.key);
    if (!next) return;
    event.preventDefault();
    setCorner(next);
  }

  const grip = (
    <button type="button" data-grip onKeyDown={onGripKey} aria-label="Move this window with the arrow keys" title="Drag, or use the arrow keys" className="flex size-8 shrink-0 cursor-grab items-center justify-center rounded-lg text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand-500/70">
      <GripHorizontal className="size-4" aria-hidden="true" />
    </button>
  );
  // The handle is at the corner that points into the page.
  const [vertical, horizontal] = corner.split("-") as ["top" | "bottom", "left" | "right"];
  const wider = horizontal === "right" ? -1 : 1;
  return (
    <div
      ref={box}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{ visibility: "hidden" }}
      className="fixed left-0 top-0 z-40 touch-none select-none will-change-transform"
    >
      <section
        aria-label={label}
        style={resize && !pill ? { width: `min(${width}px, calc(100vw - 1.5rem))` } : undefined}
        className={cn("overflow-hidden border bg-elevated text-foreground shadow-xl", pill ? "flex h-14 items-center gap-2 rounded-full pl-2 pr-2" : cn("rounded-2xl", !resize && "w-[min(320px,calc(100vw-1.5rem))]"), className)}
      >
        {children(grip)}
      </section>
      {resize && !pill ? (
        <button
          type="button"
          aria-label="Change the size of this window with the arrow keys"
          title="Drag to resize"
          onKeyDown={(event) => {
            // Towards the page is larger, as with the mouse.
            const by = { ArrowLeft: -24 * wider, ArrowRight: 24 * wider, ArrowUp: vertical === "bottom" ? 24 : -24, ArrowDown: vertical === "bottom" ? -24 : 24 }[event.key];
            if (!by) return;
            event.preventDefault();
            const next = limit(width + by);
            setWidth(next);
            write(`${storage}.width`, String(next));
          }}
          onPointerDown={(event) => {
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            sizing.current = { id: event.pointerId, startX: event.clientX, width: box.current?.offsetWidth ?? width };
          }}
          onPointerMove={(event) => {
            const start = sizing.current;
            if (start?.id === event.pointerId) setWidth(limit(start.width + (event.clientX - start.startX) * wider));
          }}
          onPointerUp={() => {
            sizing.current = null;
            write(`${storage}.width`, String(width));
          }}
          onPointerCancel={() => {
            sizing.current = null;
          }}
          className={cn(
            "absolute hidden size-5 rounded-md opacity-0 outline-none transition-opacity after:absolute after:size-2.5 after:border-foreground/50 hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-brand-500/70 md:block",
            vertical === "bottom" ? "top-0" : "bottom-0",
            horizontal === "right" ? "left-0" : "right-0",
            (vertical === "bottom") === (horizontal === "right") ? "cursor-nwse-resize" : "cursor-nesw-resize",
            vertical === "bottom" ? "after:top-1 after:border-t-2" : "after:bottom-1 after:border-b-2",
            horizontal === "right" ? "after:left-1 after:border-l-2" : "after:right-1 after:border-r-2",
          )}
        />
      ) : null}
    </div>
  );
}
