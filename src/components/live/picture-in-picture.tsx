"use client";

import * as React from "react";
import type { Track } from "livekit-client";

/**
 * A window of its own above other programs. Chrome and Edge give us an empty
 * window to draw in (Document Picture-in-Picture); Safari and Firefox can
 * only lift one video out, without our buttons. Where neither exists,
 * `kind` is null and nothing is offered.
 */

interface DocumentPictureInPicture extends EventTarget {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
  window: Window | null;
}
const documentPip = (): DocumentPictureInPicture | null => (typeof window !== "undefined" && "documentPictureInPicture" in window ? (window as unknown as { documentPictureInPicture: DocumentPictureInPicture }).documentPictureInPicture : null);

const videoPip = () => typeof document !== "undefined" && document.pictureInPictureEnabled === true;

export interface PipHandle {
  kind: "window" | "video" | null;
  /** The open window. Its page is ours to draw in. */
  window: Window | null;
  /** The video is lifted out. */
  lifted: boolean;
  open: () => Promise<boolean>;
  close: () => void;
  video: React.RefObject<HTMLVideoElement | null>;
}

/** Clothes the empty window like MeetingOS, and keeps it that way when the theme changes. */
function dress(target: Window, title: string): () => void {
  const { document: page } = target;
  page.title = title;
  for (const style of document.querySelectorAll<HTMLElement>("style,link[rel=stylesheet]")) page.head.append(page.importNode(style, true));
  const follow = () => {
    page.documentElement.className = document.documentElement.className;
    page.documentElement.lang = document.documentElement.lang;
  };
  follow();
  page.body.className = "m-0 h-screen overflow-hidden";
  const observer = new MutationObserver(follow);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

export function usePip(title: string, onClosed: () => void): PipHandle {
  const [pipWindow, setPipWindow] = React.useState<Window | null>(null);
  const [lifted, setLifted] = React.useState(false);
  const video = React.useRef<HTMLVideoElement>(null);
  const closed = React.useRef(onClosed);
  React.useEffect(() => {
    closed.current = onClosed;
  }, [onClosed]);
  const kind = documentPip() ? "window" : videoPip() ? "video" : null;

  const open = React.useCallback(async () => {
    const pip = documentPip();
    try {
      if (pip) {
        const next = await pip.requestWindow({ width: 360, height: 300 });
        const undress = dress(next, title);
        next.addEventListener("pagehide", () => {
          undress();
          setPipWindow(null);
          closed.current();
        }, { once: true });
        setPipWindow(next);
        return true;
      }
      const element = video.current;
      if (!element?.srcObject || !videoPip()) return false;
      await element.play().catch(() => undefined);
      await element.requestPictureInPicture();
      element.addEventListener("leavepictureinpicture", () => {
        setLifted(false);
        closed.current();
      }, { once: true });
      setLifted(true);
      return true;
    } catch {
      // Not allowed without a click, or refused by the person.
      return false;
    }
  }, [title]);
  const close = React.useCallback(() => {
    documentPip()?.window?.close();
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined);
  }, []);
  React.useEffect(() => close, [close]);
  return { kind, window: pipWindow, lifted, open, close, video };
}

/** Kept ready where only a video can be lifted out. */
export function PipVideo({ pip, track }: { pip: PipHandle; track: Track | null }) {
  const { video } = pip;
  React.useEffect(() => {
    const element = video.current;
    if (!element || !track) return;
    track.attach(element);
    return () => void track.detach(element);
  }, [track, video]);
  return <video ref={video} muted playsInline autoPlay aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed bottom-0 right-0 size-px opacity-0" />;
}
