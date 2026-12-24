"use client";

import * as React from "react";

/**
 * The browser's own speech recognition, for the transcript. Everyone's
 * browser listens only to its own microphone, so it is always known who said
 * something. Chrome and Edge send the sound to their maker's speech service
 * for it, which is why each person is asked first. Nothing else hears it,
 * and MeetingOS receives only the text.
 */

interface RecognitionResult { readonly isFinal: boolean; readonly 0: { readonly transcript: string } }
interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  abort: () => void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
}
type RecognitionClass = new () => Recognition;

const recognitionClass = (): RecognitionClass | null => {
  if (typeof window === "undefined") return null;
  const known = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return known.SpeechRecognition ?? known.webkitSpeechRecognition ?? null;
};
export const canTranscribe = (): boolean => recognitionClass() !== null;

export interface SpokenLine {
  id: string;
  text: string;
  final: boolean;
}

/** Half a sentence is sent at most this often. */
const INTERIM_MS = 900;

export function useSpeechToText(active: boolean, onLine: (line: SpokenLine) => void, onProblem: (message: string) => void): void {
  const report = React.useRef({ onLine, onProblem });
  React.useEffect(() => {
    report.current = { onLine, onProblem };
  }, [onLine, onProblem]);
  React.useEffect(() => {
    const Class = recognitionClass();
    if (!active || !Class) return;
    let stopped = false;
    let failures = 0;
    let timer = 0;
    let id = crypto.randomUUID();
    let sentAt = 0;
    let sent = "";
    const recognition = new Class();
    recognition.lang = navigator.language;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = ({ resultIndex, results }) => {
      failures = 0;
      let growing = "";
      for (let index = resultIndex; index < results.length; index += 1) {
        const result = results[index]!;
        const text = result[0].transcript.trim();
        if (!result.isFinal) {
          growing = `${growing} ${text}`.trim();
          continue;
        }
        if (text) report.current.onLine({ id, text, final: true });
        id = crypto.randomUUID();
        sent = "";
      }
      if (growing && growing !== sent && Date.now() - sentAt > INTERIM_MS) {
        sentAt = Date.now();
        sent = growing;
        report.current.onLine({ id, text: growing, final: false });
      }
    };
    recognition.onerror = ({ error }) => {
      // Silence is not a fault.
      if (error === "no-speech" || error === "aborted") return;
      failures += 1;
      if (error === "not-allowed" || error === "service-not-allowed" || failures > 4) {
        stopped = true;
        report.current.onProblem("Your browser's speech recognition isn't available right now, so your words aren't added to the transcript.");
      }
    };
    // Browsers stop listening after a while; the meeting goes on.
    recognition.onend = () => {
      if (!stopped) timer = window.setTimeout(start, Math.min(8_000, 300 * 2 ** failures));
    };
    const start = () => {
      try {
        recognition.start();
      } catch {
        // Already running.
      }
    };
    start();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      recognition.abort();
    };
  }, [active]);
}
