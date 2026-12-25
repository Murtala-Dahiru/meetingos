"use client";

/** The meeting's chat in the room. Every message is stored before it is shown to others. */

import * as React from "react";
import { ArrowDown, FileText, Loader2, MessageSquare, Paperclip, SendHorizontal } from "lucide-react";
import { useMeetingPhoto } from "@/components/meetings/meeting-people";
import { Avatar } from "@/components/ui/avatar";
import { showTime } from "@/lib/display-clock";
import type { ChatMessageView } from "@/lib/meetings/signals";
import type { ChatMessage } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

const LINK = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

/** Addresses become links. Only http and https, so nothing else can hide behind one. */
export function linked(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(LINK)) {
    if (match.index > at) parts.push(text.slice(at, match.index));
    parts.push(<a key={match.index} href={match[0]} target="_blank" rel="noopener noreferrer nofollow" className="break-all font-medium text-brand-700 underline underline-offset-2">{match[0]}</a>);
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

const clock = (iso: string) => showTime(iso, { hour: "2-digit", minute: "2-digit" });
/** Messages of one person in quick succession belong together. */
const continues = (before: ChatMessage | undefined, message: ChatMessage) => before !== undefined && before.participant.id === message.participant.id && Date.parse(message.createdAt) - Date.parse(before.createdAt) < 3 * 60_000;

export function MeetingChatPanel({ meetingId, messages, canWrite, onSend, onRetry }: {
  meetingId: string;
  messages: ChatMessage[];
  canWrite: boolean;
  onSend: (body: string, document?: ChatMessageView["document"]) => void;
  onRetry: (id: string) => void;
}) {
  const [draft, setDraft] = React.useState("");
  const [uploading, setUploading] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [below, setBelow] = React.useState(false);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const atEnd = React.useRef(true);

  // Follows the conversation unless someone is reading further up.
  React.useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (atEnd.current) list.scrollTop = list.scrollHeight;
    else setBelow(true);
  }, [messages]);

  function send() {
    if (!draft.trim()) return;
    atEnd.current = true;
    onSend(draft);
    setDraft("");
  }

  async function attach(file: File) {
    setUploading(true);
    setProblem(null);
    const form = new FormData();
    form.append("file", file);
    const response = await fetch(`/api/meetings/${meetingId}/workspace/documents/upload`, { method: "POST", body: form }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as { ok?: boolean; message?: string; result?: { document?: ChatMessageView["document"] } } | null;
    setUploading(false);
    if (!data?.ok || !data.result?.document) return setProblem(data?.message ?? (response?.status === 413 ? "This file is too large for this server. Files up to 4 MB always work." : "The file couldn't be sent. Check your connection."));
    const { id, name, url, mimeType } = data.result.document;
    atEnd.current = true;
    onSend(draft, { id, name, url, mimeType });
    setDraft("");
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={listRef}
        role="log"
        aria-label="Meeting chat"
        onScroll={(event) => {
          const list = event.currentTarget;
          atEnd.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
          if (atEnd.current) setBelow(false);
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
            <MessageSquare className="size-7 opacity-40" aria-hidden="true" />
            <p className="max-w-56 text-sm">Everyone in the meeting sees what you write here, also later.</p>
          </div>
        ) : (
          messages.map((message, index) => <Message key={message.clientId ?? message.id} message={message} joined={continues(messages[index - 1], message)} onRetry={onRetry} />)
        )}
      </div>
      {below ? (
        <button type="button" onClick={() => { atEnd.current = true; setBelow(false); listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" }); }} className="absolute bottom-20 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border bg-elevated px-3 py-1.5 text-xs font-semibold shadow-md outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-brand-500/70">
          <ArrowDown className="size-3.5" aria-hidden="true" />New messages
        </button>
      ) : null}
      {problem ? <p role="alert" className="border-t px-4 py-2 text-xs text-danger-700">{problem}</p> : null}
      {canWrite ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
          className="flex items-end gap-1.5 border-t p-2.5"
        >
          <input ref={picker} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void attach(file); }} />
          <button type="button" onClick={() => picker.current?.click()} disabled={uploading} aria-label="Send a file" title="Send a file" className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand-500/70 max-md:size-11">
            {uploading ? <Loader2 className="size-[18px] animate-spin" aria-hidden="true" /> : <Paperclip className="size-[18px]" aria-hidden="true" />}
          </button>
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              send();
            }}
            rows={1}
            maxLength={1000}
            placeholder="Write a message"
            aria-label="Message"
            className="max-h-32 min-h-10 min-w-0 flex-1 resize-none rounded-xl border bg-background px-3 py-2 text-base leading-6 outline-none [field-sizing:content] placeholder:text-subtle-foreground focus-visible:border-brand-500 focus-visible:ring-4 focus-visible:ring-brand-500/15 md:text-sm"
          />
          <button type="submit" disabled={!draft.trim()} aria-label="Send" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white outline-none transition-colors hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500/70 focus-visible:ring-offset-2 disabled:bg-surface-strong disabled:text-subtle-foreground max-md:size-11">
            <SendHorizontal className="size-[18px]" aria-hidden="true" />
          </button>
        </form>
      ) : (
        <p className="border-t px-4 py-3 text-xs text-muted-foreground">Only hosts can write in this chat.</p>
      )}
    </div>
  );
}

function Message({ message, joined, onRetry }: { message: ChatMessage; joined: boolean; onRetry: (id: string) => void }) {
  const photo = useMeetingPhoto(message.participant.id);
  const { document, participant, delivery } = message;
  const role = participant.role === "host" ? "Host" : participant.role === "cohost" ? "Co-host" : participant.role === "guest" ? "Guest" : null;
  return (
    <div className={cn("group flex gap-2.5 text-sm", joined ? "mt-1" : "mt-4 first:mt-0")}>
      <span className="w-8 shrink-0">{joined ? <time className="hidden pt-0.5 text-center text-2xs tabular-nums text-subtle-foreground group-hover:block">{clock(message.createdAt)}</time> : <Avatar name={participant.name} src={photo} className="size-8 text-xs" aria-hidden="true" />}</span>
      <div className="min-w-0 flex-1">
        {joined ? null : (
          <p className="flex items-baseline gap-2">
            <span className="truncate font-semibold text-foreground">{message.mine ? "You" : participant.name}</span>
            {role ? <span className="shrink-0 text-xs text-muted-foreground">{role}</span> : null}
            <time className="shrink-0 text-xs text-muted-foreground">{clock(message.createdAt)}</time>
          </p>
        )}
        {document && message.body === document.name ? null : <p className={cn("whitespace-pre-wrap break-words leading-relaxed text-foreground transition-opacity", delivery !== "sent" && "opacity-60")}>{linked(message.body)}</p>}
        {document ? (
          <a href={document.url} target="_blank" rel="noopener" className="mt-1 flex w-fit max-w-full items-center gap-2 rounded-lg border bg-surface px-3 py-2 text-[13px] font-medium outline-none hover:bg-surface-strong focus-visible:ring-2 focus-visible:ring-brand-500/70">
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="truncate">{document.name}</span>
          </a>
        ) : null}
        {delivery === "failed" ? (
          <p role="alert" className="text-xs text-danger-700">
            Not sent.{" "}
            <button type="button" onClick={() => onRetry(message.id)} className="font-semibold underline">Try again</button>
          </p>
        ) : null}
      </div>
    </div>
  );
}
