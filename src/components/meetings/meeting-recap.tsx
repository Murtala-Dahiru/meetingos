"use client";

/**
 * Meeting recap — interactive post-meeting surface for recordings and the
 * transcript. Playback streams through the authorized API (participants
 * only); transcribe/delete are host-only actions re-checked server-side.
 */

import * as React from "react";
import { Check, Copy, Download, FileText, Loader2, Search, Trash2 } from "lucide-react";
import { PersonTrigger } from "@/components/people/person-popover";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { showTime } from "@/lib/display-clock";
import { cn } from "@/lib/utils";

export interface RecapRecording {
  id: string;
  status: string;
  durationMs: number;
  sizeBytes: number;
  createdAt: string;
}

export interface RecapLine {
  id: string;
  text: string;
  /** From the start of the meeting. */
  offsetMs?: number;
  /** Known when it came from that person's own microphone. */
  speaker?: string | null;
  /** Opens their profile, when the viewer knows them. */
  person?: string | null;
}

const STATUS_LABEL: Record<string, string> = { active: "Recording", processing: "Uploading", completed: "Saved", failed: "Not saved" };

export function MeetingRecap({
  recordings,
  initialTranscript,
  isHost,
  canTranscribe,
  tookPart,
}: {
  recordings: RecapRecording[];
  initialTranscript: RecapLine[];
  isHost: boolean;
  /** Whether a transcription service is set up on this server. */
  canTranscribe: boolean;
  /** Recordings and transcripts are only for the host and those who were there. */
  tookPart: boolean;
}) {
  const [items, setItems] = React.useState(recordings);
  const [transcript, setTranscript] = React.useState(initialTranscript);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<string | null>(null);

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
    <div className="space-y-4">
      {/* Recordings */}
      <section aria-labelledby="recap-recordings" className="space-y-1.5">
        <h3 id="recap-recordings" className="eyebrow">
          <span>
            Recordings
          </span>
        </h3>
        {items.length === 0 ? (
          <p className="text-[13px] leading-5 text-muted-foreground">
            {tookPart ? "No recordings. A host can record during the meeting, and everyone sees when that happens." : "Nothing to show you here."}
          </p>
        ) : (
          <ul className="space-y-4">
            {items.map((item) => (
              <li key={item.id} className="rounded-lg border bg-background p-3">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm">
                    <Badge variant={item.status === "completed" ? "success" : "neutral"}>{STATUS_LABEL[item.status] ?? item.status}</Badge>
                    {item.status === "completed" ? (
                      <>
                        <span className="font-medium">{formatDuration(item.durationMs)}</span>
                        <span className="text-muted-foreground">· {formatSize(item.sizeBytes)}</span>
                      </>
                    ) : null}
                    <span className="text-muted-foreground">
                      · {showTime(item.createdAt, { dateStyle: "medium", timeStyle: "short" })}
                    </span>
                  </div>
                  {isHost || item.status === "completed" ? (
                    <div className="flex flex-wrap gap-2">
                      {item.status === "completed" ? (
                        <a href={`/api/recordings/${item.id}/file?download=1`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                          <Download className="size-3.5" aria-hidden="true" />
                          Download
                        </a>
                      ) : null}
                      {canTranscribe && item.status === "completed" ? (
                        <Button variant="outline" size="sm" onClick={() => void transcribe(item.id)} disabled={busyId === item.id}>
                          {busyId === item.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <FileText className="size-3.5" aria-hidden="true" />}
                          Transcribe
                        </Button>
                      ) : null}
                      {isHost ? <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setDeleting(item.id)}
                        disabled={busyId === item.id}
                        className="text-danger-700 hover:bg-danger-50 hover:text-danger-700"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Delete
                      </Button> : null}
                    </div>
                  ) : null}
                </div>
                {item.status === "completed" ? (
                  <video
                    controls
                    preload="metadata"
                    src={`/api/recordings/${item.id}/file`}
                    className="aspect-video w-full rounded-lg bg-black"
                  />
                ) : (
                  <p className="text-[13px] text-muted-foreground">
                    {item.status === "failed" ? "This recording was interrupted before it was saved." : "The file appears here once it is uploaded."}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Transcript */}
      <section aria-labelledby="recap-transcript" className="space-y-1.5">
        <h3 id="recap-transcript" className="eyebrow">
          <span>
            Transcript
          </span>
        </h3>
        {hasTranscript ? (
          <Transcript lines={transcript} />
        ) : (
          <p className="text-[13px] leading-5 text-muted-foreground">
            {!tookPart
              ? "Recordings and transcripts are for the host and the people who took part."
              : canTranscribe && hasTranscribable && isHost
                ? "No transcript yet. Choose Transcribe on a recording to make one."
                : "No transcript. A host can start one during the meeting, from the menu with more options."}
          </p>
        )}
      </section>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this recording?"
        description="The file is deleted for everyone and can't be brought back."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          if (deleting) void remove(deleting);
          setDeleting(null);
        }}
      />

      {error ? (
        <p role="alert" className={cn("rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700")}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

const at = (ms: number) => {
  const total = Math.floor(ms / 1000);
  const parts = [Math.floor((total % 3600) / 60), total % 60].map((part) => String(part).padStart(2, "0"));
  return [...(total >= 3600 ? [Math.floor(total / 3600)] : []), ...parts].join(":");
};

/** Who said what and when, searchable. Lines of one person in a row are one block. */
function Transcript({ lines }: { lines: RecapLine[] }) {
  const [query, setQuery] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  const wanted = query.trim().toLowerCase();
  const shown = wanted ? lines.filter((line) => `${line.speaker ?? ""} ${line.text}`.toLowerCase().includes(wanted)) : lines;
  const blocks: { key: string; speaker: string | null; offsetMs: number | null; texts: RecapLine[] }[] = [];
  for (const line of shown) {
    const last = blocks.at(-1);
    if (!wanted && last && line.speaker && last.speaker === line.speaker) last.texts.push(line);
    else blocks.push({ key: line.id, speaker: line.speaker ?? null, offsetMs: line.speaker ? (line.offsetMs ?? null) : null, texts: [line] });
  }
  const attributed = lines.some((line) => line.speaker);
  return (
    <>
      <div className="flex gap-2 pb-1">
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search what was said" aria-label="Search the transcript" leadingIcon={<Search aria-hidden="true" />} className="h-8" />
        <Button
          variant="outline"
          size="sm"
          onClick={() => void navigator.clipboard.writeText(lines.map((line) => (line.speaker ? `[${at(line.offsetMs ?? 0)}] ${line.speaker}: ${line.text}` : line.text)).join("\n")).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2500);
          }, () => undefined)}
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {blocks.length === 0 ? <p className="py-4 text-center text-[13px] text-muted-foreground">Nobody said “{query.trim()}”.</p> : null}
      <ol className="max-h-96 space-y-3 overflow-y-auto" tabIndex={0} aria-label="Transcript">
        {blocks.map((block) => (
          <li key={block.key} className="text-[13px] leading-5">
            {block.speaker ? (
              <p className="flex items-baseline gap-2">
                {block.texts[0]!.person ? <PersonTrigger person={block.texts[0]!.person} name={block.speaker} className="font-semibold text-foreground underline-offset-4 hover:underline">{block.speaker}</PersonTrigger> : <span className="font-semibold text-foreground">{block.speaker}</span>}
                {block.offsetMs !== null ? <span className="text-xs tabular-nums text-muted-foreground">{at(block.offsetMs)}</span> : null}
              </p>
            ) : null}
            <p className="whitespace-pre-wrap text-foreground">{block.texts.map((line) => line.text).join(" ")}</p>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">
        {attributed ? "Written down automatically from each person's own microphone, if they agreed. It can contain mistakes." : "Transcribed automatically. It doesn't say who spoke, and it can contain mistakes."}
      </p>
    </>
  );
}
