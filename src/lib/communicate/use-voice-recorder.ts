"use client";

import * as React from "react";
import { guardLeaving } from "@/lib/communicate/drafts";

/** Records a voice message: level for the picture, pieces for the file. */

export interface VoiceClip {
  blob: Blob;
  name: string;
  durationMs: number;
  waveform: number[];
  url: string;
}

const TYPES = [
  { mime: "audio/webm;codecs=opus", type: "audio/webm", extension: "weba" },
  // Safari
  { mime: "audio/mp4", type: "audio/mp4", extension: "m4a" },
  { mime: "audio/ogg;codecs=opus", type: "audio/ogg", extension: "ogg" },
];
export const MAX_VOICE_MS = 10 * 60_000;
const BARS = 48;

function explain(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError") return "The browser blocked the microphone. Allow it in the address bar and try again.";
  if (name === "NotFoundError") return "No microphone was found.";
  if (name === "NotReadableError") return "The microphone is being used by another app.";
  return "Recording couldn't start.";
}

export function shrink(levels: number[], bars = BARS): number[] {
  if (levels.length === 0) return [];
  const loudest = Math.max(0.05, ...levels);
  return Array.from({ length: Math.min(bars, levels.length) }, (_, index) => {
    const count = Math.min(bars, levels.length);
    const part = levels.slice(Math.floor((index * levels.length) / count), Math.max(Math.floor((index * levels.length) / count) + 1, Math.floor(((index + 1) * levels.length) / count)));
    return Math.round((Math.max(...part) / loudest) * 100) / 100;
  });
}

/** `kept` is a clip from before; `keep` is told of every new one, also when the screen has gone meanwhile. */
export function useVoiceRecorder(kept: VoiceClip | null, keep: (clip: VoiceClip | null) => void) {
  const [phase, setPhase] = React.useState<"idle" | "starting" | "recording" | "ready">(kept ? "ready" : "idle");
  const [problem, setProblem] = React.useState<string | null>(null);
  const [elapsed, setElapsed] = React.useState(0);
  const [levels, setLevels] = React.useState<number[]>([]);
  const [clip, setClip] = React.useState<VoiceClip | null>(kept);
  const tell = React.useRef(keep);
  React.useEffect(() => void (tell.current = keep));
  const session = React.useRef<{ stop: (keep: boolean) => void } | null>(null);

  const drop = React.useCallback(() => {
    session.current?.stop(false);
    session.current = null;
    setClip(null);
    tell.current(null);
    setPhase("idle");
    setElapsed(0);
    setLevels([]);
  }, []);

  const start = React.useCallback(async () => {
    setProblem(null);
    const format = typeof MediaRecorder === "undefined" ? undefined : TYPES.find((type) => MediaRecorder.isTypeSupported(type.mime));
    if (!format || !navigator.mediaDevices) return setProblem("This browser can't record sound.");
    setPhase("starting");
    let cancelled = false;
    session.current = { stop: () => void (cancelled = true) };
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (error) {
      setPhase("idle");
      return setProblem(explain(error));
    }
    if (cancelled) return stream.getTracks().forEach((track) => track.stop());

    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const recorder = new MediaRecorder(stream, { mimeType: format.mime, audioBitsPerSecond: 32_000 });
    const chunks: Blob[] = [];
    const heard: number[] = [];
    const startedAt = performance.now();
    let wantedClip = false;
    const release = guardLeaving();
    recorder.ondataavailable = (event) => event.data.size > 0 && chunks.push(event.data);
    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      heard.push(Math.min(1, Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length) * 4));
      const now = performance.now() - startedAt;
      setElapsed(now);
      setLevels(heard.slice(-BARS));
      if (now >= MAX_VOICE_MS) session.current?.stop(true);
    }, 100);
    const finish = () => {
      window.clearInterval(timer);
      stream.getTracks().forEach((track) => track.stop());
      void context.close();
      release();
      if (!wantedClip) return;
      const durationMs = Math.round(performance.now() - startedAt);
      const blob = new Blob(chunks, { type: format.type });
      if (blob.size === 0 || durationMs < 700) {
        setPhase("idle");
        return setProblem("That was too short. Record for at least a second.");
      }
      const next = { blob, name: `voice.${format.extension}`, durationMs, waveform: shrink(heard), url: URL.createObjectURL(blob) };
      setClip(next);
      tell.current(next);
      setPhase("ready");
    };
    recorder.onstop = finish;
    // The microphone was unplugged: keep what there is.
    stream.getAudioTracks()[0]!.onended = () => session.current?.stop(true);
    session.current = {
      stop: (wanted) => {
        if (recorder.state === "inactive") return;
        wantedClip = wanted;
        session.current = null;
        recorder.stop();
      },
    };
    recorder.start(1000);
    setPhase("recording");
  }, []);

  // Going to another conversation ends the recording, but keeps it for when the person returns.
  React.useEffect(() => () => session.current?.stop(true), []);

  return { phase, problem, elapsed, levels, clip, start, stop: React.useCallback(() => session.current?.stop(true), []), drop, dismiss: React.useCallback(() => setProblem(null), []) };
}
