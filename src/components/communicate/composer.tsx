"use client";

import * as React from "react";
import { Loader2, Mic, Paperclip, RotateCcw, SendHorizontal, Smile, Sparkles, Trash2, Type, X } from "lucide-react";
import { FileIcon, VoicePlayer } from "@/components/communicate/attachments";
import { useChat } from "@/components/communicate/chat-provider";
import { EmojiPicker } from "@/components/communicate/emoji-picker";
import { FormatBar, type Format } from "@/components/communicate/format-bar";
import { iconButton, PersonAvatar, useCoarsePointer } from "@/components/communicate/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { useAccount } from "@/lib/account-context";
import { changeChatPrefs, useChatPrefs } from "@/lib/communicate/chat-prefs";
import { api, uploadFile } from "@/lib/communicate/client";
import { draftPlace } from "@/lib/communicate/drafts";
import { encodeMentions } from "@/lib/communicate/format";
import { codeBlock, mark, markLines, newLine, type Edit } from "@/lib/communicate/formatting";
import { formatBytes, formatDuration, MAX_FILES_PER_MESSAGE, MAX_MESSAGE_CHARS, type ConversationDetail, type QuoteView } from "@/lib/communicate/model";
import type { ConversationStore } from "@/lib/communicate/store";
import { MAX_VOICE_MS, useVoiceRecorder } from "@/lib/communicate/use-voice-recorder";
import { cn } from "@/lib/utils";

/** The picture itself, straight from the person's disk. */
function Thumb({ file, name, broken }: { file: File | undefined; name: string; broken: boolean }) {
  const image = React.useRef<HTMLImageElement>(null);
  const [failed, setFailed] = React.useState(false);
  const picture = file && !broken && !failed && /^image\/(png|jpeg|gif|webp)$/.test(file.type);
  React.useEffect(() => {
    if (!picture || !file || !image.current) return;
    const url = URL.createObjectURL(file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file, picture]);
  // eslint-disable-next-line @next/next/no-img-element -- a local file
  return picture ? <img ref={image} alt="" onError={() => setFailed(true)} className="-ml-1 size-9 shrink-0 rounded-md bg-surface-strong object-cover" /> : <FileIcon name={name} className="size-4 text-muted-foreground" />;
}

export interface ComposerHandle {
  focus: () => void;
  addFiles: (files: File[]) => void;
  insert: (text: string) => void;
  reply: (quote: QuoteView) => void;
}

/** Mount it with a `key` per conversation and thread: a draft belongs to its place. */
export function Composer({
  store,
  detail,
  threadRootId = null,
  onEditLast,
  placeholder,
  autoFocus,
  ref,
}: {
  store: ConversationStore;
  detail: ConversationDetail;
  threadRootId?: string | null;
  onEditLast?: () => void;
  placeholder: string;
  autoFocus?: boolean;
  ref?: React.Ref<ComposerHandle>;
}) {
  const me = useChat((chat) => chat.me);
  const { toast } = useToast();
  const coarse = useCoarsePointer();
  const draftKey = threadRootId ? `${store.id}:${threadRootId}` : store.id;
  const owner = useAccount()?.id ?? me ?? "me";
  // The draft is kept outside: it, its uploads and a recording survive going elsewhere.
  const kept = React.useMemo(() => draftPlace(owner, store.id, draftKey), [draftKey, owner, store.id]);
  const { draft, uploads } = React.useSyncExternalStore(kept.subscribe, kept.get, kept.get);
  const { replyTo, alsoInMain } = draft;
  const prefs = useChatPrefs();
  const [caret, setCaret] = React.useState(0);
  const [choice, setChoice] = React.useState(0);
  const [dismissed, setDismissed] = React.useState<number | null>(null);
  const [sendingVoice, setSendingVoice] = React.useState(false);
  const recorder = useVoiceRecorder(kept.clip, kept.setClip);
  const area = React.useRef<HTMLTextAreaElement>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const typedAt = React.useRef(0);
  const listId = React.useId();

  const setDraft = (next: Partial<typeof draft>) => kept.change(next);
  const clearReply = () => kept.change({ replyTo: null });

  // Grows with the text, up to about ten lines.
  React.useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 220)}px`;
  }, [draft.text, recorder.phase]);

  React.useEffect(() => {
    if (autoFocus && !window.matchMedia("(pointer: coarse)").matches) area.current?.focus();
  }, [autoFocus]);

  /* ── Mentions ─────────────────────────────────────────────────────────── */

  const before = draft.text.slice(0, caret);
  const asked = /(?:^|[\s(])@([\p{L}\p{N}._'-]*(?: [\p{L}\p{N}._'-]*)?)$/u.exec(before);
  const at = asked ? before.length - asked[1]!.length - 1 : -1;
  const query = asked?.[1]!.toLowerCase() ?? "";
  const people =
    asked && dismissed !== at
      ? [
          ...detail.members.filter((member) => member.id !== me && member.name.toLowerCase().split(/\s+/).concat(member.name.toLowerCase()).some((part) => part.startsWith(query))).map((member) => ({ id: member.id, name: member.name, guest: member.guest })),
          ...(detail.can.mentionEveryone && detail.kind !== "direct" && "everyone".startsWith(query) ? [{ id: "everyone", name: "everyone", guest: false }] : []),
        ].slice(0, 7)
      : [];
  const chosen = Math.min(choice, Math.max(0, people.length - 1));

  function pickPerson(person: { id: string; name: string }) {
    const text = `${draft.text.slice(0, at)}@${person.name} ${draft.text.slice(caret)}`;
    setDraft({ text, picked: [...draft.picked.filter((item) => item.id !== person.id), { id: person.id, name: person.name }] });
    place(at + person.name.length + 2);
    setChoice(0);
  }
  function place(position: number) {
    setCaret(position);
    requestAnimationFrame(() => {
      area.current?.focus();
      area.current?.setSelectionRange(position, position);
    });
  }
  function insert(text: string) {
    const from = area.current?.selectionStart ?? draft.text.length;
    const to = area.current?.selectionEnd ?? from;
    setDraft({ text: draft.text.slice(0, from) + text + draft.text.slice(to) });
    place(from + text.length);
  }
  /** Goes through the browser's own editing, so Ctrl+Z takes it back. */
  function apply(edit: Edit) {
    const field = area.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(edit.from, edit.to);
    const done = edit.from === edit.to && !edit.insert ? true : document.execCommand(edit.insert ? "insertText" : "delete", false, edit.insert);
    if (!done) setDraft({ text: draft.text.slice(0, edit.from) + edit.insert + draft.text.slice(edit.to) });
    setCaret(edit.select[1]);
    if (done) field.setSelectionRange(...edit.select);
    else requestAnimationFrame(() => field.setSelectionRange(...edit.select));
  }
  function format(what: Format) {
    const field = area.current;
    if (!field) return;
    const { value, selectionStart: from, selectionEnd: to } = field;
    apply(what === "block" ? codeBlock(value, from, to) : what === "quote" || what === "bullets" || what === "numbers" ? markLines(value, from, to, what) : mark(value, from, to, what));
  }

  /* ── Files ────────────────────────────────────────────────────────────── */

  function addFiles(files: File[]) {
    if (kept.addFiles(files) > 0) toast({ title: `Up to ${MAX_FILES_PER_MESSAGE} files fit in one message`, variant: "info" });
  }
  React.useImperativeHandle(ref, () => ({ focus: () => area.current?.focus(), addFiles, insert, reply: (quote) => { kept.change({ replyTo: quote }); area.current?.focus(); } }));

  /* ── Sending ──────────────────────────────────────────────────────────── */

  const busy = uploads.some((item) => !item.file && !item.problem);
  const ready = uploads.flatMap((item) => (item.file ? [item.file] : []));
  const tooLong = draft.text.length > MAX_MESSAGE_CHARS;
  const canSend = !busy && !tooLong && (draft.text.trim() !== "" || ready.length > 0);

  function send() {
    if (!canSend) return;
    store.send({ body: encodeMentions(draft.text.trim(), draft.picked), files: ready, replyTo, threadRootId, alsoInMain: threadRootId !== null && alsoInMain });
    kept.clear();
    typedAt.current = 0;
    area.current?.focus();
  }
  async function sendVoice() {
    if (!recorder.clip) return;
    setSendingVoice(true);
    const { blob, name, durationMs, waveform } = recorder.clip;
    const result = await uploadFile(store.id, blob, name, { purpose: "voice", durationMs, waveform });
    setSendingVoice(false);
    if (!result.ok) return toast({ title: "Voice message not sent", description: result.message, variant: "danger" });
    store.send({ body: "", files: [result.data], replyTo, threadRootId });
    recorder.drop();
    clearReply();
  }

  function onChange(event: React.ChangeEvent<HTMLTextAreaElement>) {
    const text = event.target.value;
    setDraft({ text });
    setCaret(event.target.selectionStart);
    setChoice(0);
    setDismissed(null);
    if (text.trim() && Date.now() - typedAt.current > 3_500) {
      typedAt.current = Date.now();
      void api(`conversations/${store.id}/me`, { body: { do: "typing", threadRootId } });
    }
  }
  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (people.length > 0) {
      const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (step) {
        event.preventDefault();
        return setChoice((chosen + step + people.length) % people.length);
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        return pickPerson(people[chosen]!);
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        return setDismissed(at);
      }
    }
    const command = event.ctrlKey || event.metaKey;
    if (event.key === "Enter") {
      // On a phone Enter is a new line; the button sends.
      if (command || (prefs.enterSends && !event.shiftKey && !coarse)) {
        event.preventDefault();
        return send();
      }
      const { selectionStart: from, selectionEnd: to, value } = event.currentTarget;
      const next = from === to ? newLine(value, from) : null;
      if (!next) return;
      event.preventDefault();
      return apply(next);
    }
    if (event.key === "ArrowUp" && draft.text === "" && onEditLast) {
      event.preventDefault();
      return onEditLast();
    }
    if (event.key === "Escape" && replyTo) clearReply();
    if (command && !event.altKey) {
      const what: Format | undefined = event.shiftKey ? ({ KeyX: "strike", Digit7: "numbers", Digit8: "bullets", Digit9: "quote" } as const)[event.code as "KeyX"] : ({ b: "bold", i: "italic", e: "code" } as const)[event.key.toLowerCase() as "b"];
      if (!what) return;
      event.preventDefault();
      format(what);
    }
  }

  const recording = recorder.phase !== "idle";
  return (
    <div data-call-avoid="bottom" className="shrink-0 px-3 pb-3 md:px-4">
      {recorder.problem ? (
        <p role="alert" className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
          {recorder.problem}
          <button type="button" className="rounded-md p-1 hover:bg-danger-100" onClick={recorder.dismiss} aria-label="Dismiss"><X className="size-4" aria-hidden="true" /></button>
        </p>
      ) : null}
      <div className="relative rounded-xl border border-border-strong bg-background transition-colors focus-within:border-brand-500">
        {people.length > 0 ? (
          <ul id={listId} role="listbox" aria-label="Mention somebody" className="absolute bottom-full left-0 z-20 mb-1.5 w-72 max-w-full overflow-hidden rounded-xl border bg-elevated p-1 shadow-lg">
            {people.map((person, index) => (
              <li
                key={person.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === chosen}
                onPointerDown={(event) => {
                  event.preventDefault();
                  pickPerson(person);
                }}
                className={cn("flex cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px]", index === chosen && "bg-surface-strong")}
              >
                {person.id === "everyone" ? <span className="flex size-6 items-center justify-center rounded-full bg-surface-strong text-caption font-semibold">@</span> : <PersonAvatar id={person.id} name={person.name} size="xs" presence={false} />}
                <span className="truncate font-medium">{person.name}</span>
                {person.id === "everyone" ? <span className="truncate text-muted-foreground">Notify all {detail.memberCount}</span> : person.guest ? <span className="text-muted-foreground">Guest</span> : null}
              </li>
            ))}
          </ul>
        ) : null}

        {replyTo ? (
          <div className="flex items-center gap-2 border-b py-1.5 pl-3 pr-1.5 text-[13px]">
            <p className="min-w-0 flex-1 truncate text-muted-foreground"><span className="font-medium text-foreground">Reply to {replyTo.senderName}</span> {replyTo.preview}</p>
            <button type="button" className={cn(iconButton, "size-7 md:size-7")} onClick={clearReply} aria-label="Don't reply to this message"><X aria-hidden="true" /></button>
          </div>
        ) : null}

        {uploads.length > 0 ? (
          <ul aria-label="Files to send" className="flex max-h-40 flex-wrap gap-2 overflow-y-auto border-b p-2">
            {uploads.map((item) => (
              <li key={item.key} className={cn("relative flex w-60 max-w-full items-center gap-2 overflow-hidden rounded-lg border py-1.5 pl-2.5 pr-1", item.problem && "border-danger-200 bg-danger-50")}>
                <Thumb file={item.source} name={item.name} broken={Boolean(item.problem)} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{item.name}</p>
                  <p className={cn("text-caption", item.problem ? "text-danger-700" : "text-subtle-foreground")} title={item.problem}>{item.problem ?? (item.file ? formatBytes(item.size) : item.progress >= 1 ? "Checking…" : `${Math.round(item.progress * 100)}%`)}</p>
                </div>
                {item.problem && item.source ? (
                  <button type="button" className={cn(iconButton, "size-7 md:size-7")} aria-label={`Try ${item.name} again`} onClick={() => kept.retry(item.key)}><RotateCcw aria-hidden="true" /></button>
                ) : null}
                <button type="button" className={cn(iconButton, "size-7 md:size-7")} aria-label={`Remove ${item.name}`} onClick={() => kept.removeUpload(item.key)}><X aria-hidden="true" /></button>
                {item.file || item.problem ? null : <span role="progressbar" aria-label={`Uploading ${item.name}`} aria-valuenow={Math.round(item.progress * 100)} aria-valuemin={0} aria-valuemax={100} className="absolute bottom-0 left-0 h-0.5 bg-brand-600 transition-[width]" style={{ width: `${item.progress * 100}%` }} />}
              </li>
            ))}
          </ul>
        ) : null}

        {recording ? (
          <div className="flex min-h-[52px] items-center gap-2 p-1.5">
            <button type="button" className={iconButton} onClick={recorder.drop} aria-label="Discard recording" disabled={sendingVoice}><Trash2 aria-hidden="true" /></button>
            {recorder.phase === "ready" && recorder.clip ? (
              <>
                <div className="min-w-0 flex-1"><VoicePlayer file={{ id: "draft", durationMs: recorder.clip.durationMs, waveform: recorder.clip.waveform, removed: false }} src={recorder.clip.url} /></div>
                <Button variant="accent" size="sm" loading={sendingVoice} onClick={() => void sendVoice()}>Send</Button>
              </>
            ) : (
              <>
                <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-danger-600 motion-reduce:animate-none" aria-hidden="true" />
                <span role="timer" className="w-10 text-[13px] tabular-nums">{formatDuration(recorder.elapsed / 1000)}</span>
                <div aria-hidden="true" className="flex h-8 min-w-0 flex-1 items-center justify-end gap-px overflow-hidden">
                  {recorder.levels.map((level, index) => <span key={index} style={{ height: `${Math.max(10, level * 100)}%` }} className="w-1 shrink-0 rounded-full bg-muted-foreground" />)}
                </div>
                <span className="sr-only" role="status">{recorder.phase === "starting" ? "Starting the microphone" : `Recording, up to ${MAX_VOICE_MS / 60_000} minutes`}</span>
                <Button variant="secondary" size="sm" onClick={recorder.stop} disabled={recorder.phase !== "recording"}>Stop</Button>
              </>
            )}
          </div>
        ) : (
          <>
            {prefs.formatBar ? <FormatBar onFormat={format} /> : null}
            <textarea
              ref={area}
              value={draft.text}
              rows={1}
              onChange={onChange}
              onKeyDown={onKeyDown}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              onPaste={(event) => {
                const files = [...event.clipboardData.files];
                if (files.length === 0) return;
                event.preventDefault();
                addFiles(files);
              }}
              placeholder={placeholder}
              aria-label={placeholder}
              aria-autocomplete="list"
              aria-controls={people.length > 0 ? listId : undefined}
              aria-activedescendant={people.length > 0 ? `${listId}-${chosen}` : undefined}
              enterKeyHint={coarse || !prefs.enterSends ? "enter" : "send"}
              className="block max-h-[220px] w-full resize-none bg-transparent px-3 pb-1 pt-2.5 text-base leading-6 text-foreground outline-none placeholder:text-subtle-foreground md:text-body md:leading-[22px]"
            />
            <div className="flex flex-wrap items-center gap-0.5 px-1.5 pb-1.5">
              <input ref={picker} type="file" multiple hidden onChange={(event) => { addFiles([...(event.target.files ?? [])]); event.target.value = ""; }} />
              <Tooltip content="Attach files"><button type="button" className={iconButton} onClick={() => picker.current?.click()} aria-label="Attach files"><Paperclip aria-hidden="true" /></button></Tooltip>
              <EmojiPicker align="start" onPick={insert}><button type="button" className={iconButton} aria-label="Insert emoji"><Smile aria-hidden="true" /></button></EmojiPicker>
              <Tooltip content={prefs.formatBar ? "Hide formatting" : "Formatting"}><button type="button" className={iconButton} aria-pressed={prefs.formatBar} onPointerDown={(event) => event.preventDefault()} onClick={() => changeChatPrefs({ formatBar: !prefs.formatBar })} aria-label="Formatting"><Type aria-hidden="true" /></button></Tooltip>
              <Tooltip content="Record a voice message"><button type="button" className={iconButton} onClick={() => void recorder.start()} aria-label="Record a voice message"><Mic aria-hidden="true" /></button></Tooltip>
              {detail.asGuest ? null : <DraftReplies conversationId={store.id} threadRootId={threadRootId} onUse={(text) => { setDraft({ text, picked: [] }); place(text.length); }} />}
              {threadRootId && detail.kind !== "direct" ? (
                <label className="ml-1.5 flex min-w-0 items-center gap-2 text-caption text-muted-foreground"><Checkbox checked={alsoInMain} onCheckedChange={(value) => setDraft({ alsoInMain: value === true })} /><span className="truncate">Also send to {detail.kind === "channel" ? `#${detail.title}` : "the group"}</span></label>
              ) : null}
              <span className="flex-1" />
              {draft.text.length > MAX_MESSAGE_CHARS - 500 ? <span className={cn("text-caption tabular-nums", tooLong ? "text-danger-700" : "text-subtle-foreground")}>{(MAX_MESSAGE_CHARS - draft.text.length).toLocaleString("en-US")}</span> : null}
              <button type="button" onClick={send} disabled={!canSend} aria-label="Send" title={prefs.enterSends ? "Send (Enter)" : "Send (Ctrl+Enter)"} className="ml-auto flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:bg-surface-strong disabled:text-subtle-foreground md:size-8">
                {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <SendHorizontal className="size-4" aria-hidden="true" />}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Suggestions to start from. Choosing one fills the text field; sending stays with the person. */
function DraftReplies({ conversationId, threadRootId, onUse }: { conversationId: string; threadRootId: string | null; onUse: (text: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const [state, setState] = React.useState<{ drafts?: string[]; problem?: string } | null>(null);
  const [instruction, setInstruction] = React.useState("");
  async function ask() {
    setState(null);
    const result = await api<{ drafts: string[] }>("ai", { body: { task: "reply", conversationId, threadRootId: threadRootId ?? undefined, instruction: instruction.trim() || undefined } });
    setState(result.ok ? { drafts: result.data.drafts } : { problem: result.message });
  }
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) void ask(); }}>
      <PopoverTrigger asChild><button type="button" className={iconButton} aria-label="Draft a reply with AI" title="Draft a reply with AI"><Sparkles aria-hidden="true" /></button></PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-80 max-w-[calc(100vw-1rem)] p-3">
        <p className="text-[13px] font-semibold">Reply drafts by AI</p>
        <p className="text-caption text-muted-foreground">Pick one to edit. Nothing is sent for you.</p>
        <div aria-live="polite" className="mt-2 space-y-1.5">
          {!state ? <p className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Reading the conversation…</p> : null}
          {state?.problem ? <p className="py-2 text-[13px] leading-5 text-muted-foreground">{state.problem}</p> : null}
          {state?.drafts?.map((draft, index) => (
            <button key={index} type="button" onClick={() => { onUse(draft); setOpen(false); }} className="block w-full rounded-lg border px-3 py-2 text-left text-[13px] leading-5 hover:border-brand-500 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">{draft}</button>
          ))}
        </div>
        <form className="mt-2 flex gap-2" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
          <input value={instruction} onChange={(event) => setInstruction(event.target.value)} maxLength={500} placeholder="Say how, e.g. decline kindly" aria-label="How to reply" className="h-8 min-w-0 flex-1 rounded-lg border border-border-strong bg-background px-2.5 text-[13px] outline-none focus-visible:border-brand-500" />
          <Button type="submit" size="sm" variant="secondary" disabled={!state}>Redraft</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
