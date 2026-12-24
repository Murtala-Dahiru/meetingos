"use client";

import * as React from "react";
import { Mic } from "lucide-react";
import { useMicLevel } from "@/components/communicate/call-parts";

/** Trying out camera and microphone: before joining, and in Settings. */

export type PreviewState = "starting" | "on" | "blocked" | "missing" | "stopped";
interface Preview {
  state: PreviewState;
  stream: MediaStream | null;
}

/** Opens one device for the preview and lets go of it when it isn't needed. */
export function usePreview(kind: "video" | "audio", wanted: boolean, deviceId: string | undefined): Preview & { again: () => void } {
  const [attempt, setAttempt] = React.useState(0);
  const [result, setResult] = React.useState<(Preview & { key: string }) | null>(null);
  const key = `${wanted}:${deviceId ?? ""}:${attempt}`;
  const again = React.useCallback(() => setAttempt((count) => count + 1), []);
  React.useEffect(() => {
    if (!wanted) return;
    let active = true;
    let stream: MediaStream | null = null;
    const device = deviceId ? { deviceId } : true;
    const request = navigator.mediaDevices
      ? navigator.mediaDevices.getUserMedia(kind === "video" ? { video: { ...(deviceId ? { deviceId } : {}), width: { ideal: 1280 }, height: { ideal: 720 } } } : { audio: device })
      : Promise.reject(new Error("no media devices"));
    request.then(
      (opened) => {
        if (!active) return opened.getTracks().forEach((track) => track.stop());
        stream = opened;
        setResult({ key, state: "on", stream });
        // Unplugged, or taken by the system.
        opened.getTracks()[0]?.addEventListener("ended", () => active && setResult({ key, state: "stopped", stream: null }));
      },
      (error: unknown) => {
        const blocked = error instanceof DOMException && error.name === "NotAllowedError";
        if (active) setResult({ key, state: blocked ? "blocked" : "missing", stream: null });
      },
    );
    return () => {
      active = false;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [deviceId, key, kind, wanted]);
  const stuck = wanted && result?.key === key && result.state !== "on";
  React.useEffect(() => {
    if (!stuck) return;
    // Allowed or plugged in meanwhile: try again without being asked.
    const name = (kind === "video" ? "camera" : "microphone") as PermissionName;
    let permission: PermissionStatus | null = null;
    void navigator.permissions?.query({ name }).then((status) => {
      permission = status;
      status.onchange = () => status.state === "granted" && again();
    }, () => undefined);
    navigator.mediaDevices?.addEventListener?.("devicechange", again);
    return () => {
      if (permission) permission.onchange = null;
      navigator.mediaDevices?.removeEventListener?.("devicechange", again);
    };
  }, [again, kind, stuck]);
  const shown = wanted && result?.key === key ? result : { state: "starting" as const, stream: null };
  return { state: shown.state, stream: shown.stream, again };
}

/** Moves when the microphone hears something, and says so once it has. */
export function MicCheck({ stream }: { stream: MediaStream }) {
  const bar = React.useRef<HTMLSpanElement | null>(null);
  const [heard, setHeard] = React.useState(false);
  const level = React.useCallback((value: number) => {
    if (bar.current) bar.current.style.transform = `scaleX(${value})`;
    if (value > 0.12) setHeard(true);
  }, []);
  useMicLevel(stream.getAudioTracks()[0] ?? null, false, level);
  return (
    <div className="flex items-center gap-3 text-[13px] text-muted-foreground">
      <Mic className="size-4 shrink-0" aria-hidden="true" />
      <span className="h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-surface-strong" aria-hidden="true">
        <span ref={bar} className="block h-full origin-left rounded-full bg-success-500 transition-transform duration-100" style={{ transform: "scaleX(0)" }} />
      </span>
      <span role="status">{heard ? "Your microphone works" : "Say something to test your microphone"}</span>
    </div>
  );
}
