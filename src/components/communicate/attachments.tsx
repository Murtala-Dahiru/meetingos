"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, Download, File, FileSpreadsheet, FileText, FileArchive, Pause, Play, Presentation, X } from "lucide-react";
import { iconButton } from "@/components/communicate/shared";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { fileUrl } from "@/lib/communicate/client";
import { formatBytes, formatDuration, type ChatFileView } from "@/lib/communicate/model";
import { cn } from "@/lib/utils";

export function FileIcon({ name, className }: { name: string; className?: string }) {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  const Icon = ["xlsx", "xls", "csv", "ods"].includes(extension) ? FileSpreadsheet : ["pptx", "ppt", "odp"].includes(extension) ? Presentation : extension === "zip" ? FileArchive : ["pdf", "docx", "doc", "txt", "md", "rtf", "odt"].includes(extension) ? FileText : File;
  return <Icon className={cn("size-5 shrink-0", className)} strokeWidth={1.6} aria-hidden="true" />;
}

const canShow = (file: ChatFileView) => !file.removed && (file.preview === "image" || file.preview === "video" || file.preview === "pdf");

/** What was sent with a message. */
export function Attachments({ files }: { files: ChatFileView[] }) {
  const [open, setOpen] = React.useState<string | null>(null);
  const pictures = files.filter((file) => file.preview === "image" && !file.removed);
  const others = files.filter((file) => file.purpose !== "voice" && !pictures.includes(file));
  return (
    <div className="mt-1.5 space-y-1.5">
      {files.filter((file) => file.purpose === "voice").map((file) => <VoicePlayer key={file.id} file={file} />)}
      {pictures.length > 0 ? (
        <div className={cn("grid max-w-lg gap-1.5", pictures.length > 1 && "grid-cols-2 sm:grid-cols-3")}>
          {pictures.map((file) => <Picture key={file.id} file={file} single={pictures.length === 1} onOpen={() => setOpen(file.id)} />)}
        </div>
      ) : null}
      {others.map((file) => (
        <div key={file.id} className="flex max-w-sm items-center gap-3 rounded-lg border bg-background py-2 pl-3 pr-1.5">
          <FileIcon name={file.name} className="text-muted-foreground" />
          <div className="min-w-0 flex-1">
            {canShow(file) ? (
              <button type="button" onClick={() => setOpen(file.id)} className="block max-w-full truncate rounded-sm text-left text-[13px] font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">{file.name}</button>
            ) : (
              <p className="truncate text-[13px] font-medium">{file.name}</p>
            )}
            <p className="text-caption text-subtle-foreground">{file.removed ? "Removed" : formatBytes(file.sizeBytes)}</p>
          </div>
          {file.removed ? null : (
            <a href={fileUrl(file.id, true)} download className={iconButton} aria-label={`Download ${file.name}`}><Download aria-hidden="true" /></a>
          )}
        </div>
      ))}
      {others.filter((file) => file.preview === "audio" && !file.removed).map((file) => <audio key={file.id} controls preload="none" src={fileUrl(file.id)} className="h-10 w-full max-w-sm" />)}
      <FileViewer files={files.filter(canShow)} openId={open} onOpen={setOpen} />
    </div>
  );
}

function Picture({ file, single, onOpen }: { file: ChatFileView; single: boolean; onOpen: () => void }) {
  const [failed, setFailed] = React.useState(false);
  const ratio = file.width && file.height ? file.width / file.height : 4 / 3;
  // The place is reserved, so the conversation doesn't jump while pictures load.
  const style = single ? { aspectRatio: String(Math.min(3, Math.max(0.6, ratio))), width: `min(100%, ${Math.round(Math.min(448, file.width ?? 448, 320 * ratio))}px)` } : { aspectRatio: "1" };
  return (
    <button type="button" onClick={onOpen} aria-label={`Open ${file.name}`} style={style} className="relative block overflow-hidden rounded-lg border bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
      {failed ? (
        <span className="flex size-full items-center justify-center p-3 text-center text-caption text-muted-foreground">{file.name} couldn&apos;t be loaded</span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- private file behind a short-lived redirect
        <img src={fileUrl(file.id)} alt={file.name} loading="lazy" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover" />
      )}
    </button>
  );
}

export function FileViewer({ files, openId, onOpen }: { files: ChatFileView[]; openId: string | null; onOpen: (id: string | null) => void }) {
  const index = files.findIndex((file) => file.id === openId);
  const file = files[index];
  if (!file) return null;
  const step = (by: number) => onOpen(files[(index + by + files.length) % files.length]!.id);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onOpen(null))}>
      <DialogContent
        showClose={false}
        aria-describedby={undefined}
        onKeyDown={(event) => {
          if (files.length > 1 && event.key === "ArrowRight") step(1);
          if (files.length > 1 && event.key === "ArrowLeft") step(-1);
        }}
        className="flex h-[calc(100svh-2rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0"
      >
        <div className="flex h-12 shrink-0 items-center gap-1 border-b pl-4 pr-2">
          <DialogTitle className="min-w-0 flex-1 truncate text-sm">{file.name}</DialogTitle>
          {files.length > 1 ? (
            <>
              <button type="button" className={iconButton} onClick={() => step(-1)} aria-label="Previous file"><ChevronLeft aria-hidden="true" /></button>
              <span className="text-caption tabular-nums text-muted-foreground">{index + 1} of {files.length}</span>
              <button type="button" className={iconButton} onClick={() => step(1)} aria-label="Next file"><ChevronRight aria-hidden="true" /></button>
            </>
          ) : null}
          <a href={fileUrl(file.id, true)} download className={iconButton} aria-label="Download"><Download aria-hidden="true" /></a>
          <button type="button" className={iconButton} onClick={() => onOpen(null)} aria-label="Close"><X aria-hidden="true" /></button>
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center bg-surface">
          {file.preview === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element -- private file behind a short-lived redirect
            <img key={file.id} src={fileUrl(file.id)} alt={file.name} className="max-h-full max-w-full object-contain" />
          ) : file.preview === "video" ? (
            <video key={file.id} src={fileUrl(file.id)} controls className="max-h-full max-w-full" />
          ) : (
            <iframe key={file.id} src={fileUrl(file.id)} title={file.name} className="size-full" />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Only one voice message plays at a time. */
let playing: HTMLAudioElement | null = null;

export function VoicePlayer({ file, src }: { file: Pick<ChatFileView, "id" | "durationMs" | "waveform" | "removed">; src?: string }) {
  const audio = React.useRef<HTMLAudioElement>(null);
  const [state, setState] = React.useState<"idle" | "loading" | "playing" | "failed">("idle");
  const [at, setAt] = React.useState(0);
  const [rate, setRate] = React.useState(1);
  const total = (file.durationMs ?? 0) / 1000;
  const bars = file.waveform.length ? file.waveform : Array.from({ length: 40 }, () => 0.3);
  if (file.removed) return <p className="text-[13px] text-muted-foreground">Voice message removed</p>;

  async function toggle() {
    const element = audio.current;
    if (!element) return;
    if (!element.paused) return element.pause();
    if (playing && playing !== element) playing.pause();
    playing = element;
    setState("loading");
    // After a failure or an expired link, ask for a new one.
    if (element.error) element.load();
    element.playbackRate = rate;
    await element.play().catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "AbortError")) setState("failed");
    });
  }
  const seek = (seconds: number) => {
    const element = audio.current;
    if (!element || !total) return;
    element.currentTime = Math.min(total, Math.max(0, seconds));
    setAt(element.currentTime);
  };

  return (
    <div className="flex max-w-sm items-center gap-2.5 rounded-xl border bg-background py-1.5 pl-1.5 pr-2.5">
      <audio
        ref={audio}
        src={src ?? fileUrl(file.id)}
        preload="none"
        onPlaying={() => setState("playing")}
        onPause={() => setState("idle")}
        onError={() => setState("failed")}
        onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
        onEnded={() => { setState("idle"); setAt(0); }}
      />
      <button type="button" onClick={() => void toggle()} aria-label={state === "playing" ? "Pause" : "Play voice message"} aria-busy={state === "loading"} className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background">
        {state === "playing" ? <Pause className="size-4 fill-current" aria-hidden="true" /> : <Play className="size-4 translate-x-px fill-current" aria-hidden="true" />}
      </button>
      {state === "failed" ? (
        <p role="alert" className="flex-1 text-caption text-danger-700">Couldn&apos;t be played. Try again.</p>
      ) : (
        <div
          role="slider"
          tabIndex={0}
          aria-label="Position"
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(at)}
          aria-valuetext={formatDuration(at)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            event.preventDefault();
            event.stopPropagation();
            seek(at + (event.key === "ArrowRight" ? 5 : -5));
          }}
          onPointerDown={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            seek(((event.clientX - box.left) / box.width) * total);
          }}
          className="flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-px rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
        >
          {bars.map((height, index) => (
            <span key={index} style={{ height: `${Math.max(12, Math.min(1, height) * 100)}%` }} className={cn("min-w-px flex-1 rounded-full", total && index / bars.length < at / total ? "bg-brand-600" : "bg-border-strong")} />
          ))}
        </div>
      )}
      <span className="w-9 text-right text-caption tabular-nums text-muted-foreground">{formatDuration(at > 0 ? at : total)}</span>
      <button
        type="button"
        onClick={() => {
          const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
          setRate(next);
          if (audio.current) audio.current.playbackRate = next;
        }}
        aria-label={`Speed ${rate} times`}
        className="rounded-md px-1.5 py-1 text-caption font-medium tabular-nums text-muted-foreground hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
      >
        {rate}×
      </button>
    </div>
  );
}
