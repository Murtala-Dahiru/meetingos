"use client";

import * as React from "react";

type LiveMediaSession = MediaSession & { setMicrophoneActive?: (on: boolean) => void; setCameraActive?: (on: boolean) => void };

/**
 * The browser's own controls for a running conversation: the buttons on the
 * lock screen, on headsets and in Chrome's media bubble, the small window
 * Chrome asks for when the person changes to another tab, and Ctrl+Shift+D
 * and E wherever they are in MeetingOS.
 */
export function useBrowserControls({ micOn, cameraOn, toggleMic, toggleCamera, hangUp, openPip, closePip }: {
  micOn: boolean;
  cameraOn: boolean;
  toggleMic: () => void;
  toggleCamera: () => void;
  hangUp: () => void;
  openPip: () => Promise<boolean>;
  closePip: () => void;
}): { pipClosed: () => void } {
  const byItself = React.useRef(false);
  const latest = React.useRef({ toggleMic, toggleCamera, hangUp });
  React.useEffect(() => {
    latest.current = { toggleMic, toggleCamera, hangUp };
  }, [hangUp, toggleCamera, toggleMic]);

  React.useEffect(() => {
    const session = navigator.mediaSession as LiveMediaSession | undefined;
    if (!session) return;
    const handlers: [string, () => void][] = [
      ["togglemicrophone", () => latest.current.toggleMic()],
      ["togglecamera", () => latest.current.toggleCamera()],
      ["hangup", () => latest.current.hangUp()],
      ["enterpictureinpicture", () => {
        byItself.current = true;
        void openPip();
      }],
    ];
    const set = (name: string, handler: (() => void) | null) => {
      try {
        session.setActionHandler(name as MediaSessionAction, handler);
      } catch {
        // This browser doesn't know that one.
      }
    };
    for (const [name, handler] of handlers) set(name, handler);
    return () => {
      for (const [name] of handlers) set(name, null);
    };
  }, [openPip]);

  React.useEffect(() => {
    const session = navigator.mediaSession as LiveMediaSession | undefined;
    session?.setMicrophoneActive?.(micOn);
    session?.setCameraActive?.(cameraOn);
  }, [cameraOn, micOn]);

  React.useEffect(() => {
    // What opened by itself closes by itself.
    const seen = () => document.visibilityState === "visible" && byItself.current && closePip();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, [closePip]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.repeat) return;
      const run = { d: latest.current.toggleMic, e: latest.current.toggleCamera }[event.key.toLowerCase()];
      if (!run) return;
      event.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return {
    pipClosed: React.useCallback(() => {
      byItself.current = false;
    }, []),
  };
}
