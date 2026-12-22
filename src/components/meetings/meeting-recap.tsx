"use client";

/**
 * Meeting recap — interactive post-meeting surface for recordings and the
 * transcript. Playback streams through the authorized API (participants
 * only); transcribe/delete are host-only actions re-checked server-side.
 */

import * as React from "react";
import { FileText, Loader2, Trash2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface RecapRecording {
  id: string;
  status: string;
  durationMs: number;
  sizeBytes: number;
  createdAt: string;
}

export function MeetingRecap({
  recordings,
  initialTranscript,
  isHost,
}: {
  recordings: RecapRecording[];
  initialTranscript: { id: string; text: string }[];
  isHost: boolean;
}) {
  const [items, setItems] = React.useState(recordings);
  const [transcript, setTranscript] = React.useState(initialTranscript);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function transcribe(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/recordings/${id}/transcribe`, { method: "POST" });
      const data = (await response.json().catch(() => null)) as
        | { ok: boolean; transcript?: { id: string; text: string }; message?: string }
        | null;
      if (data?.ok && data.transcript) {
        setTranscript((current) => [...current, data.transcript!]);
      } else {
        setError(data?.message ?? "Transcription failed.");
      }
    } catch {
      setError("Transcription failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/recordings/${id}/file`, { method: "DELETE" });
      if (response.ok) {
        setItems((current) => current.filter((item) => item.id !== id));
      } else {
        const data = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(data?.message ?? "Deletion failed.");
      }
    } catch {
      setError("Deletion failed.");
    } finally {
      setBusyId(null);
    }
  }

  function formatDuration(ms: number): string {
    const total = Math.round(ms / 1000);
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  function formatSize(bytes: number): string {
    if (bytes > 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  const hasTranscript = transcript.length > 0;
  const hasTranscribable = items.some((item) => item.status === "completed");

  return (
    <div className="space-y-6">
      {/* Recordings */}
      <section aria-labelledby="recap-recordings" className="space-y-3">
        <h2 id="recap-recordings" className="text-lg font-semibold tracking-tight">
          <span className="inline-flex items-center gap-2">
            <Video className="size-4 text-subtle-foreground" aria-hidden="true" />
            Recordings
          </span>
        </h2>
        {items.length === 0 ? (
          <p className="rounded-xl border border-dashed bg-surface p-4 text-sm text-muted-foreground">
            No recordings for this meeting. The host can record from the in-meeting toolbar — everyone is
            notified while a recording runs.
          </p>
        ) : (
          <ul className="space-y-4">
            {items.map((item) => (
              <li key={item.id} className="rounded-xl border bg-background p-4 shadow-xs">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm">
                    <Badge variant={item.status === "completed" ? "success" : "neutral"}>{item.status}</Badge>
                    <span className="font-medium">{formatDuration(item.durationMs)}</span>
                    <span className="text-muted-foreground">· {formatSize(item.sizeBytes)}</span>
                    <span className="text-muted-foreground">
                      · {new Date(item.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                    </span>
                  </div>
                  {isHost ? (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void transcribe(item.id)}
                        disabled={busyId === item.id || item.status !== "completed"}
                      >
                        {busyId === item.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <FileText className="size-3.5" aria-hidden="true" />}
                        Transcribe
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void remove(item.id)}
                        disabled={busyId === item.id}
                        className="text-red-600 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Delete
                      </Button>
                    </div>
                  ) : null}
                </div>
                {item.status === "completed" ? (
                  // eslint-disable-next-line jsx-a11y/media-has-caption -- meeting recording playback
                  <video
                    controls
                    preload="metadata"
                    src={`/api/recordings/${item.id}/file`}
                    className="aspect-video w-full rounded-lg bg-slate-950"
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Transcript */}
      <section aria-labelledby="recap-transcript" className="space-y-3">
        <h2 id="recap-transcript" className="text-lg font-semibold tracking-tight">
          <span className="inline-flex items-center gap-2">
            <FileText className="size-4 text-subtle-foreground" aria-hidden="true" />
            Transcript
          </span>
        </h2>
        {hasTranscript ? (
          transcript.map((segment) => (
            <p key={segment.id} className="whitespace-pre-wrap rounded-xl border bg-background p-4 text-sm leading-relaxed shadow-xs">
              {segment.text}
            </p>
          ))
        ) : (
          <p className="rounded-xl border border-dashed bg-surface p-4 text-sm text-muted-foreground">
            {hasTranscribable && isHost
              ? "No transcript yet — select Transcribe on a recording to generate one (automatic, no speaker attribution)."
              : "No transcript available for this meeting."}
          </p>
        )}
        {hasTranscript ? (
          <p className="text-xs text-muted-foreground">
            Automatic transcription — plain text without speaker attribution or timestamps.
          </p>
        ) : null}
      </section>

      {error ? (
        <p role="alert" className={cn("rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700")}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
