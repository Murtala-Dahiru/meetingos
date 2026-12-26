"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { CalendarClock, ChevronDown, CircleAlert, Paperclip, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { deleteDraftAction, saveDraftAction, sendDraftAction } from "@/app/(app)/inbox/actions";
import { splitQuoted } from "@/components/inbox/message-body";
import { RecipientField } from "@/components/inbox/recipient-field";
import { SampleTag, shortDateTime, timePresets, useMediaQuery } from "@/components/inbox/shared";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { formatBytes } from "@/lib/inbox/model";
import { removeDraftFile, uploadDraftFile } from "@/lib/inbox/upload";
import { fromLocalInput, showTime, toLocalInput } from "@/lib/display-clock";
import { findInvalidAddresses, splitAddresses } from "@/lib/inbox/addresses";
import type { AccountView, ComposeKind, ConversationDetail, DraftView, MessageView } from "@/lib/inbox/model";

/**
 * The composer: a docked window beside the thread on larger screens and a full
 * screen on phones. Work is saved while typing, closing keeps the draft, and
 * nothing is sent without pressing Send. AI only edits the text, with undo.
 */

export interface ComposeRequest {
  key: number;
  kind: ComposeKind;
  conversation: ConversationDetail | null;
  /** The message being answered or forwarded; the latest one by default. */
  messageId?: string;
  draft?: DraftView;
  to?: string[];
  subject?: string;
  /** The mailbox being looked at: a new message starts from there. */
  accountId?: string | null;
}

interface Fields {
  accountId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  quote: string;
}

const TITLES: Record<ComposeKind, string> = {
  to: "New message",
  reply: "Reply",
  "reply-all": "Reply to all",
  forward: "Forward",
};

const longDate = (iso: string) =>
  showTime(iso, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

function targetOf(request: ComposeRequest): MessageView | null {
  const messages = request.conversation?.messages ?? [];
  return messages.find((message) => message.id === request.messageId) ?? messages[messages.length - 1] ?? null;
}

function initialFields(request: ComposeRequest, accounts: AccountView[]): Fields {
  const { draft, conversation, kind } = request;
  const usable = accounts.filter((account) => account.status !== "needs-reconnect");
  const fallback = (usable.find((account) => account.id === request.accountId) ?? usable[0] ?? accounts[0])?.id ?? "";
  if (draft) {
    const { own, quoted } = draft.composeKind === "reply" || draft.composeKind === "reply-all" ? splitQuoted(draft.bodyPlain) : { own: draft.bodyPlain, quoted: "" };
    return { accountId: draft.accountId, to: draft.to, cc: draft.cc, bcc: draft.bcc, subject: draft.subject, body: own, quote: quoted };
  }
  const base = { accountId: conversation?.accountId ?? fallback, to: request.to ?? [], cc: [], bcc: [], subject: request.subject ?? "", body: "", quote: "" };
  const target = targetOf(request);
  if (!conversation || !target || kind === "to") return base;

  const bare = conversation.subject.replace(/^((re|fwd?|aw|wg):\s*)+/i, "");
  if (kind === "forward") {
    const header = [
      "---------- Forwarded message ----------",
      `From: ${target.from.name} <${target.from.email}>`,
      `Date: ${longDate(target.sentAt)}`,
      `Subject: ${conversation.subject}`,
      `To: ${target.to.map((person) => person.email).join(", ")}`,
    ].join("\n");
    return { ...base, subject: `Fwd: ${bare}`, body: `\n\n${header}\n\n${target.bodyPlain}` };
  }

  // Answering one's own message continues with the same recipients.
  const own = conversation.accountEmailAddress.toLowerCase();
  const others = (people: { email: string }[]) => people.map((person) => person.email).filter((email) => email.toLowerCase() !== own);
  const to = target.isFromOwner ? others(target.to) : [target.from.email];
  const extra = kind === "reply-all" ? [...(target.isFromOwner ? [] : others(target.to)), ...others(target.cc)] : [];
  const lead = `On ${longDate(target.sentAt)}, ${target.from.name || target.from.email} wrote:`;
  return {
    ...base,
    to,
    cc: extra.filter((email, index) => !to.includes(email) && extra.indexOf(email) === index),
    subject: `Re: ${bare}`,
    quote: `${lead}\n${splitQuoted(target.bodyPlain).own.split("\n").map((line) => `> ${line}`).join("\n")}`,
  };
}

const fullBody = (fields: Fields) => (fields.quote ? `${fields.body.trimEnd()}\n\n${fields.quote}` : fields.body);

/** `progress` is there while it uploads. */
interface DraftFileItem {
  key: string;
  id: string | null;
  name: string;
  sizeBytes: number;
  progress: number | null;
}

type SaveState = "idle" | "saving" | "saved" | "error";

export function Composer({
  request,
  accounts,
  aiEnabled,
  backgroundSending,
  onClose,
  onSent,
}: {
  request: ComposeRequest;
  accounts: AccountView[];
  aiEnabled: boolean;
  /** False when scheduled messages only go out while an Inbox is open. */
  backgroundSending: boolean;
  onClose: (result: "kept" | "discarded" | "untouched" | "scheduled") => void;
  onSent: (conversationId: string | null) => void;
}) {
  const { toast } = useToast();
  const phone = useMediaQuery("(max-width: 767px)");
  const { kind, conversation } = request;
  const [initial] = React.useState(() => initialFields(request, accounts));
  const [fields, setFields] = React.useState(initial);
  const [pending, setPending] = React.useState({ to: "", cc: "", bcc: "" });
  const [showCopies, setShowCopies] = React.useState(initial.cc.length + initial.bcc.length > 0);
  const [saveState, setSaveState] = React.useState<SaveState>(request.draft?.id ? "saved" : "idle");
  const [busy, setBusy] = React.useState<"sending" | "scheduling" | "closing" | null>(null);
  const [problem, setProblem] = React.useState<{ text: string; unconfirmed: boolean } | null>(
    request.draft?.errorMessage
      ? { text: request.draft.errorMessage, unconfirmed: request.draft.state === "unconfirmed" }
      : null,
  );
  const [confirm, setConfirm] = React.useState<"discard" | "resend" | "no-subject" | null>(null);
  const [writing, setWriting] = React.useState(false);
  const [previousBody, setPreviousBody] = React.useState<string | null>(null);
  const [files, setFiles] = React.useState<DraftFileItem[]>(() =>
    (request.draft?.files ?? []).map((file) => ({ key: file.id, id: file.id, name: file.fileName, sizeBytes: file.sizeBytes, progress: null })),
  );
  const [filesChanged, setFilesChanged] = React.useState(false);
  const uploading = files.some((file) => file.progress !== null);
  const uploads = React.useRef(new Map<string, AbortController>());
  const filePicker = React.useRef<HTMLInputElement>(null);
  const bodyRef = React.useRef<HTMLTextAreaElement>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const draftId = React.useRef<string | undefined>(request.draft?.id || undefined);
  const savedText = React.useRef(JSON.stringify(initial));
  const queue = React.useRef<Promise<boolean>>(Promise.resolve(true));

  const isReply = kind === "reply" || kind === "reply-all";
  const target = targetOf(request);
  const forwarded = kind === "forward" ? (target?.attachments.filter((file) => !file.isInline) ?? []) : [];
  const account = accounts.find((item) => item.id === fields.accountId);
  const locked = request.draft?.state === "unconfirmed" || problem?.unconfirmed === true;
  const [thread] = React.useState(() => ({
    conversationId: request.draft?.conversationId ?? conversation?.id ?? null,
    replyToMessageId: request.draft?.replyToMessageId ?? target?.id ?? null,
  }));
  const latest = React.useRef(fields);
  const current: Fields = {
    ...fields,
    to: [...fields.to, ...splitAddresses(pending.to)],
    cc: [...fields.cc, ...splitAddresses(pending.cc)],
    bcc: [...fields.bcc, ...splitAddresses(pending.bcc)],
  };
  const snapshot = JSON.stringify(current);
  const edited = snapshot !== JSON.stringify(initial);
  const changed = edited || filesChanged;

  React.useEffect(() => {
    latest.current = JSON.parse(snapshot) as Fields;
  }, [snapshot]);

  /** Saves run one after another, so an older version never overwrites a newer one. */
  const save = React.useCallback(
    (options: { scheduledAt?: Date; background: boolean }): Promise<boolean> => {
      queue.current = queue.current.then(async () => {
        const value = latest.current;
        const text = JSON.stringify(value);
        if (!options.scheduledAt && draftId.current && text === savedText.current) return true;
        setSaveState("saving");
        const result = await saveDraftAction(
          {
            draftId: draftId.current,
            accountId: value.accountId,
            ...thread,
            composeKind: kind,
            to: value.to,
            cc: value.cc,
            bcc: value.bcc,
            subject: value.subject,
            bodyPlain: fullBody(value),
            scheduledAtIso: options.scheduledAt?.toISOString() ?? null,
          },
          { background: options.background },
        ).catch(() => ({ ok: false, message: "You appear to be offline.", data: undefined }));
        if (result.ok && result.data) {
          draftId.current = result.data.draftId;
          savedText.current = text;
          setSaveState("saved");
          return true;
        }
        setSaveState("error");
        if (!options.background) setProblem({ text: result.message ?? "The draft couldn't be saved.", unconfirmed: false });
        return false;
      });
      return queue.current;
    },
    [kind, thread],
  );

  // Autosave after a pause in typing.
  React.useEffect(() => {
    if (!edited || busy || locked) return;
    const timer = window.setTimeout(() => void save({ background: true }), 1200);
    return () => window.clearTimeout(timer);
  }, [snapshot, edited, busy, locked, save]);

  // Leaving the page with unsaved text asks first.
  React.useEffect(() => {
    if (!changed || saveState === "saved") return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed, saveState]);

  React.useEffect(() => {
    const running = uploads.current;
    return () => {
      abortRef.current?.abort();
      running.forEach((upload) => upload.abort());
    };
  }, []);

  /** Files belong to the saved draft, so that comes first. */
  async function addFiles(chosen: File[]) {
    if (chosen.length === 0 || busy || locked) return;
    setProblem(null);
    const added = chosen.map((file) => ({ file, item: { key: crypto.randomUUID(), id: null, name: file.name, sizeBytes: file.size, progress: 0 } as DraftFileItem }));
    setFiles((list) => [...list, ...added.map(({ item }) => item)]);
    setFilesChanged(true);
    const drop = (key: string) => setFiles((list) => list.filter((item) => item.key !== key));
    const change = (key: string, patch: Partial<DraftFileItem>) => setFiles((list) => list.map((item) => (item.key === key ? { ...item, ...patch } : item)));
    if (!(await save({ background: true }))) {
      added.forEach(({ item }) => drop(item.key));
      return setProblem({ text: "The draft couldn't be saved, so no file was added. Try again.", unconfirmed: false });
    }
    // One after another: the limit for all files together is checked with each.
    for (const { file, item } of added) {
      const controller = new AbortController();
      uploads.current.set(item.key, controller);
      const result = await uploadDraftFile(draftId.current!, file, { signal: controller.signal, onProgress: (progress) => change(item.key, { progress }) });
      uploads.current.delete(item.key);
      if (result.ok) change(item.key, { id: result.id, progress: null });
      else {
        drop(item.key);
        if (!controller.signal.aborted) setProblem({ text: result.message, unconfirmed: false });
      }
    }
  }

  async function removeFile(file: DraftFileItem) {
    if (!file.id) return uploads.current.get(file.key)?.abort();
    const result = await removeDraftFile(file.id);
    if (!result.ok) return setProblem({ text: result.message ?? "The file couldn't be removed.", unconfirmed: false });
    setFilesChanged(true);
    setFiles((list) => list.filter((item) => item.key !== file.key));
  }

  const update = (patch: Partial<Fields>) => setFields((value) => ({ ...value, ...patch }));

  async function close() {
    if (busy) return;
    if (!changed || locked) return onClose(draftId.current && changed ? "kept" : "untouched");
    setBusy("closing");
    const saved = await save({ background: true });
    setBusy(null);
    if (saved) onClose("kept");
    else setProblem({ text: "Your draft couldn't be saved. Copy your text before closing, or discard it.", unconfirmed: false });
  }

  function checkRecipients(): boolean {
    const invalid = findInvalidAddresses([...current.to, ...current.cc, ...current.bcc]);
    if (current.to.length === 0) setProblem({ text: "Add at least one recipient.", unconfirmed: false });
    else if (invalid.length > 0) setProblem({ text: `Check this address: ${invalid[0]}`, unconfirmed: false });
    else return true;
    return false;
  }

  async function send(options: { withoutSubject?: boolean; resend?: boolean } = {}) {
    if (busy || uploading || !checkRecipients()) return;
    if (!current.subject.trim() && !options.withoutSubject && !locked) return setConfirm("no-subject");
    setConfirm(null);
    setProblem(null);
    setBusy("sending");
    latest.current = current;
    if (!locked && !(await save({ background: true }))) {
      setBusy(null);
      setProblem({ text: "The message couldn't be saved, so it wasn't sent. Try again.", unconfirmed: false });
      return;
    }
    const result = await sendDraftAction(draftId.current!, { resendUnconfirmed: options.resend }).catch(() => ({
      ok: false as const,
      code: "unconfirmed",
      message: "The connection dropped while sending. Check whether the message was sent before trying again.",
      data: undefined,
    }));
    setBusy(null);
    if (result.ok) {
      toast({ title: result.data?.alreadySent ? "Already sent" : "Message sent", variant: "success" });
      onSent(result.data?.conversationId ?? null);
    } else {
      setProblem({ text: result.message ?? "The message wasn't sent.", unconfirmed: result.code === "unconfirmed" });
    }
  }

  async function schedule(at: Date) {
    if (busy || uploading || !checkRecipients()) return;
    setProblem(null);
    setBusy("scheduling");
    latest.current = current;
    const saved = await save({ background: false, scheduledAt: at });
    setBusy(null);
    if (!saved) return;
    toast({ title: `Scheduled for ${shortDateTime(at)}`, variant: "success" });
    onClose("scheduled");
  }

  async function write(mode: string) {
    const controller = new AbortController();
    abortRef.current = controller;
    setWriting(true);
    setProblem(null);
    try {
      const response = await fetch("/api/inbox/ai/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: thread.conversationId, mode, draftText: fields.body }),
        signal: controller.signal,
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; text?: string; message?: string } | null;
      if (result?.ok && result.text) {
        setPreviousBody(fields.body);
        update({ body: result.text });
        bodyRef.current?.focus();
      } else {
        setProblem({ text: result?.message ?? "Writing help didn't answer. Your text is unchanged.", unconfirmed: false });
      }
    } catch {
      if (!controller.signal.aborted) setProblem({ text: "Writing help couldn't be reached. Your text is unchanged.", unconfirmed: false });
    } finally {
      setWriting(false);
    }
  }

  async function discard() {
    setConfirm(null);
    setBusy("closing");
    await queue.current;
    const result = draftId.current ? await deleteDraftAction(draftId.current).catch(() => ({ ok: false, message: undefined })) : { ok: true };
    setBusy(null);
    if (result.ok) onClose("discarded");
    else setProblem({ text: ("message" in result && result.message) || "The draft couldn't be deleted.", unconfirmed: false });
  }

  const status =
    saveState === "saving" ? "Saving…" : saveState === "saved" ? "Draft saved" : saveState === "error" ? "Not saved" : "";

  return (
    <DialogPrimitive.Root open modal={phone} onOpenChange={(open) => (open ? undefined : void close())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onInteractOutside={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => {
            if (isReply || request.draft) {
              event.preventDefault();
              bodyRef.current?.focus();
              bodyRef.current?.setSelectionRange(0, 0);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void send();
            }
          }}
          onDragOver={(event) => event.dataTransfer.types.includes("Files") && event.preventDefault()}
          onDrop={(event) => {
            if (event.dataTransfer.files.length === 0) return;
            event.preventDefault();
            void addFiles([...event.dataTransfer.files]);
          }}
          className="fixed inset-0 z-40 flex flex-col bg-elevated outline-none animate-slide-up md:inset-auto md:bottom-0 md:right-6 md:h-[min(40rem,calc(100svh-5rem))] md:w-[36rem] md:rounded-t-xl md:border md:border-b-0 md:shadow-xl"
        >
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border pl-4 pr-2">
            <DialogPrimitive.Title className="text-body font-semibold text-foreground">{TITLES[kind]}</DialogPrimitive.Title>
            <span role="status" className={saveState === "error" ? "text-caption text-danger-700" : "text-caption text-subtle-foreground"}>
              {status}
            </span>
            <span className="flex-1" />
            <Button variant="ghost" size="icon-sm" className="max-md:size-11" aria-label="Save and close" loading={busy === "closing"} onClick={() => void close()}>
              {busy === "closing" ? null : <X aria-hidden="true" />}
            </Button>
          </div>

          {problem ? (
            <div role="alert" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-danger-200 bg-danger-50 px-4 py-2.5 text-[13px] text-danger-700">
              <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1 basis-48">{problem.text}</p>
              {problem.unconfirmed ? (
                <span className="flex gap-2">
                  <Button variant="outline" size="xs" loading={busy === "sending"} onClick={() => void send()}>
                    Check again
                  </Button>
                  <Button variant="outline" size="xs" onClick={() => setConfirm("resend")}>
                    Send anyway
                  </Button>
                </span>
              ) : null}
            </div>
          ) : null}

          {request.draft?.state === "scheduled" && request.draft.scheduledAt ? (
            <p role="status" className="shrink-0 border-b border-border bg-surface px-4 py-2 text-[13px] text-muted-foreground">
              {changed
                ? "No longer scheduled, because you changed it. Send it or pick a new time."
                : `Scheduled for ${shortDateTime(new Date(request.draft.scheduledAt))}. Changing it cancels the scheduled time.`}
            </p>
          ) : null}

          <fieldset disabled={busy === "sending" || locked} className="flex min-h-0 flex-1 flex-col">
            <legend className="sr-only">Message</legend>
            <div className="shrink-0">
              {accounts.length > 1 ? (
                <div className="flex items-center gap-2 border-b border-border px-4 py-1">
                  <span className="w-12 shrink-0 text-[13px] text-muted-foreground">From</span>
                  <Select
                    value={fields.accountId}
                    // A reply has to come from the mailbox that holds the thread.
                    disabled={isReply}
                    onValueChange={(accountId) => update({ accountId })}
                  >
                    <SelectTrigger aria-label="Send from" className="h-8 border-transparent bg-transparent px-1 text-[13px] shadow-none disabled:border-transparent disabled:bg-transparent disabled:[&>svg]:hidden">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {accounts.map((item) => (
                        <SelectItem key={item.id} value={item.id} disabled={item.status === "needs-reconnect"}>
                          {item.emailAddress}
                          {item.isDevelopment ? " (sample data)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              <RecipientField
                label="To"
                values={fields.to}
                pending={pending.to}
                onChange={(to) => update({ to })}
                onPendingChange={(to) => setPending((value) => ({ ...value, to }))}
                autoFocus={!isReply && !request.draft && fields.to.length === 0}
                trailing={
                  showCopies ? null : (
                    <Button variant="ghost" size="xs" onClick={() => setShowCopies(true)}>
                      Cc Bcc
                    </Button>
                  )
                }
              />
              {showCopies ? (
                <>
                  <RecipientField label="Cc" values={fields.cc} pending={pending.cc} onChange={(cc) => update({ cc })} onPendingChange={(cc) => setPending((value) => ({ ...value, cc }))} />
                  <RecipientField label="Bcc" values={fields.bcc} pending={pending.bcc} onChange={(bcc) => update({ bcc })} onPendingChange={(bcc) => setPending((value) => ({ ...value, bcc }))} />
                </>
              ) : null}
              <div className="flex items-center gap-2 border-b border-border px-4 py-1.5">
                <label htmlFor="composer-subject" className="w-12 shrink-0 text-[13px] text-muted-foreground">
                  Subject
                </label>
                <input
                  id="composer-subject"
                  value={fields.subject}
                  maxLength={900}
                  onChange={(event) => update({ subject: event.target.value })}
                  className="h-7 min-w-0 flex-1 bg-transparent text-[16px] font-medium text-foreground outline-none sm:text-[13px]"
                />
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              <textarea
                ref={bodyRef}
                aria-label="Message"
                value={fields.body}
                onChange={(event) => update({ body: event.target.value })}
                className="min-h-40 w-full flex-1 resize-none bg-transparent px-4 py-3 text-[16px] leading-[1.6] text-foreground outline-none sm:text-[14px]"
              />
              {fields.quote ? (
                <details className="shrink-0 px-4 pb-3 text-[13px]">
                  <summary className="w-fit cursor-pointer rounded text-caption text-muted-foreground hover:text-foreground">Quoted message included</summary>
                  <p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap border-l-2 border-border pl-3 text-muted-foreground">
                    {fields.quote.replace(/^>\s?/gm, "")}
                  </p>
                  <Button variant="ghost" size="xs" className="mt-1" onClick={() => update({ quote: "" })}>
                    Remove quote
                  </Button>
                </details>
              ) : null}
              {kind === "forward" && !conversation ? (
                <p className="flex shrink-0 items-center gap-1.5 px-4 pb-3 text-caption text-muted-foreground">
                  <Paperclip className="size-3.5" aria-hidden="true" />
                  Attachments of the original message are sent along.
                </p>
              ) : null}
              {forwarded.length > 0 ? (
                <p className="flex shrink-0 items-center gap-1.5 px-4 pb-3 text-caption text-muted-foreground">
                  <Paperclip className="size-3.5" aria-hidden="true" />
                  Includes {forwarded.map((file) => file.filename).join(", ")}
                </p>
              ) : null}
              {files.length > 0 ? (
                <ul aria-label="Files of this message" className="flex shrink-0 flex-wrap gap-2 px-4 pb-3">
                  {files.map((file) => (
                    <li key={file.key} className="flex h-9 max-w-full items-center gap-2 rounded-lg border border-border pl-2.5 pr-1 text-[13px] text-foreground">
                      <Paperclip className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" />
                      <span className="min-w-0 max-w-48 truncate font-medium">{file.name}</span>
                      <span className="shrink-0 text-caption tabular-nums text-subtle-foreground">
                        {file.progress === null ? formatBytes(file.sizeBytes) : `${Math.round(file.progress * 100)}%`}
                      </span>
                      <Button type="button" variant="ghost" size="icon-xs" className="max-md:size-8" aria-label={`${file.progress === null ? "Remove" : "Stop uploading"} ${file.name}`} onClick={() => void removeFile(file)}>
                        <X aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            {previousBody !== null || writing ? (
              <div className="flex shrink-0 items-center gap-2 border-t border-border bg-brand-50 px-4 py-1.5 text-caption text-brand-800" role="status">
                <Sparkles className="size-3.5" aria-hidden="true" />
                <span className="flex-1">{writing ? "Writing…" : "AI changed this text. Check it before you send."}</span>
                {writing ? (
                  <Button variant="ghost" size="xs" onClick={() => abortRef.current?.abort()}>
                    Stop
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        update({ body: previousBody! });
                        setPreviousBody(null);
                      }}
                    >
                      <Undo2 aria-hidden="true" />
                      Undo
                    </Button>
                    <Button variant="ghost" size="xs" onClick={() => setPreviousBody(null)}>
                      Keep
                    </Button>
                  </>
                )}
              </div>
            ) : null}
          </fieldset>

          <div className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-2.5 max-md:pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
            <div className="flex">
              <Button className="rounded-r-none max-md:h-11" loading={busy === "sending"} disabled={busy !== null || writing || uploading || locked} onClick={() => void send()}>
                Send
              </Button>
              <SchedulePopover disabled={busy !== null || writing || uploading || locked} backgroundSending={backgroundSending} onSchedule={(at) => void schedule(at)} />
            </div>
            <input
              ref={filePicker}
              type="file"
              multiple
              hidden
              aria-label="Files to add"
              onChange={(event) => {
                void addFiles([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
            <Button variant="ghost" size="icon" className="max-md:size-11" aria-label="Add files" title="Add files" disabled={busy !== null || locked} onClick={() => filePicker.current?.click()}>
              <Paperclip aria-hidden="true" />
            </Button>
            {aiEnabled ? (
              <WriteMenu
                disabled={writing || busy !== null || locked}
                hasThread={thread.conversationId !== null}
                hasText={fields.body.trim() !== ""}
                onSelect={(mode) => void write(mode)}
              />
            ) : null}
            {account?.isDevelopment ? (
              <span className="flex min-w-0 items-center gap-1.5 text-caption text-subtle-foreground">
                <SampleTag />
                <span className="truncate max-sm:hidden">Not delivered to anyone</span>
              </span>
            ) : null}
            <span className="flex-1" />
            <Button
              variant="ghost"
              size="icon"
              className="max-md:size-11"
              aria-label="Discard draft"
              title="Discard draft"
              disabled={busy !== null}
              onClick={() => (changed || draftId.current ? setConfirm("discard") : onClose("untouched"))}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>

          <ConfirmDialog
            open={confirm === "discard"}
            onOpenChange={() => setConfirm(null)}
            tone="danger"
            title="Discard this draft?"
            description="The text will be deleted. This can't be undone."
            confirmLabel="Discard"
            onConfirm={() => void discard()}
          />
          <ConfirmDialog
            open={confirm === "no-subject"}
            onOpenChange={() => setConfirm(null)}
            title="Send without a subject?"
            confirmLabel="Send"
            onConfirm={() => void send({ withoutSubject: true })}
          />
          <ConfirmDialog
            open={confirm === "resend"}
            onOpenChange={() => setConfirm(null)}
            title="Send this message again?"
            description="The first attempt may have gone through. Look in your Sent mail first; sending again could deliver it twice."
            confirmLabel="Send again"
            onConfirm={() => void send({ resend: true, withoutSubject: true })}
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function SchedulePopover({
  disabled,
  backgroundSending,
  onSchedule,
}: {
  disabled: boolean;
  backgroundSending: boolean;
  onSchedule: (at: Date) => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="icon"
          aria-label="Schedule sending"
          disabled={disabled}
          className="w-8 rounded-l-none border-l border-ink-foreground/20 max-md:h-11 max-md:w-11"
        >
          <ChevronDown aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-80 p-2">
        <ScheduleOptions
          backgroundSending={backgroundSending}
          onSchedule={(at) => {
            setOpen(false);
            onSchedule(at);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function ScheduleOptions({ backgroundSending, onSchedule }: { backgroundSending: boolean; onSchedule: (at: Date) => void }) {
  const [presets] = React.useState(() => timePresets());
  const [minimum] = React.useState(() => toLocalInput(new Date()));
  const [custom, setCustom] = React.useState("");
  const date = fromLocalInput(custom);
  return (
    <div>
      <p className="px-2.5 py-1.5 text-caption font-semibold text-subtle-foreground">Send later</p>
      {presets.map(({ label, at }) => (
        <Button key={label} variant="ghost" className="w-full justify-start px-2.5 font-normal text-foreground" onClick={() => onSchedule(at)}>
          {label}
          <span className="ml-auto text-caption text-subtle-foreground">{shortDateTime(at)}</span>
        </Button>
      ))}
      <form
        className="mt-1 flex gap-2 border-t border-border px-1 pt-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (date) onSchedule(date);
        }}
      >
        <div className="min-w-0 flex-1">
          <Input type="datetime-local" aria-label="Date and time" min={minimum} value={custom} onChange={(event) => setCustom(event.target.value)} />
        </div>
        <Button type="submit" variant="outline" disabled={!date}>
          <CalendarClock aria-hidden="true" />
          Set
        </Button>
      </form>
      {backgroundSending ? null : (
        <p className="px-1 pt-2 text-caption text-muted-foreground">
          Goes out while your Inbox is open, or the next time you open it after this time.
        </p>
      )}
    </div>
  );
}

function WriteMenu({
  disabled,
  hasThread,
  hasText,
  onSelect,
}: {
  disabled: boolean;
  hasThread: boolean;
  hasText: boolean;
  onSelect: (mode: string) => void;
}) {
  const item = (mode: string, label: string, enabled: boolean) => (
    <DropdownMenuItem key={mode} disabled={!enabled} onSelect={() => onSelect(mode)}>
      {label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="max-md:h-11" disabled={disabled}>
          <Sparkles className="text-brand-600" aria-hidden="true" />
          Write
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-56">
        <DropdownMenuLabel>From the conversation</DropdownMenuLabel>
        {item("draft", "Draft a reply", hasThread)}
        {item("follow-up", "Draft a follow-up", hasThread)}
        {item("meeting-invite", "Propose a meeting", hasThread)}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Your text</DropdownMenuLabel>
        {item("fix", "Fix spelling and grammar", hasText)}
        {item("concise", "Make it shorter", hasText)}
        {item("expand", "Write it out", hasText)}
        {item("professional", "More professional", hasText)}
        {item("friendly", "Friendlier", hasText)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
