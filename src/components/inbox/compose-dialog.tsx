"use client";

import * as React from "react";
import {
  CalendarClock,
  ChevronDown,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import type {
  AccountView,
  ComposeKind,
  ConversationDetail,
  DraftView,
} from "@/lib/inbox/model";
import {
  deleteDraftAction,
  saveDraftAction,
  sendDraftAction,
} from "@/app/(app)/inbox/actions";

/**
 * The composer (Part 3.4): compose, reply, reply-all, forward, drafts, and
 * scheduling in one dialog. AI assist transforms the text — never sends.
 * ⌘/Ctrl+Enter sends; every send is guarded by an idempotency key so a retry
 * can never double-send.
 */

export interface ComposeState {
  kind: ComposeKind;
  conversationId: string | null;
  draft?: DraftView;
}

const SUBJECT_PREFIX: Record<"reply" | "reply-all" | "forward", string> = {
  reply: "Re: ",
  "reply-all": "Re: ",
  forward: "Fwd: ",
};

function buildQuote(conversation: ConversationDetail | null): string {
  if (!conversation) return "";
  const last = conversation.messages[conversation.messages.length - 1];
  if (!last) return "";
  const date = new Date(last.sentAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const quoted = last.bodyPlain
    .split("\n")
    .slice(0, 12)
    .map((line) => `> ${line}`)
    .join("\n");
  return `\n\nOn ${date}, ${last.from.name} wrote:\n${quoted}`;
}

export function ComposeDialog({
  state,
  onOpenChange,
  accounts,
  conversation,
  onSent,
}: {
  state: ComposeState | null;
  onOpenChange: (open: boolean) => void;
  accounts: AccountView[];
  /** Reader detail when the compose targets the open conversation. */
  conversation: ConversationDetail | null;
  onSent: (conversationId: string | null) => void;
}) {
  const { toast } = useToast();
  const [to, setTo] = React.useState("");
  const [cc, setCc] = React.useState("");
  const [bcc, setBcc] = React.useState("");
  const [showCcBcc, setShowCcBcc] = React.useState(false);
  const [subject, setSubject] = React.useState("");
  const [body, setBody] = React.useState("");
  const [accountId, setAccountId] = React.useState(accounts[0]?.id ?? "");
  const [sending, setSending] = React.useState(false);
  const [aiBusy, setAiBusy] = React.useState(false);
  const [scheduleAt, setScheduleAt] = React.useState("");
  const [confirmDeleteDraft, setConfirmDeleteDraft] = React.useState(false);
  const [draftId, setDraftId] = React.useState<string | null>(null);
  const bodyRef = React.useRef<HTMLTextAreaElement>(null);

  const kind = state?.kind ?? "to";

  // Prefill when the dialog opens (new compose, or editing a draft).
  React.useEffect(() => {
    if (!state) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- deliberate one-shot prefill when the composer opens
    setDraftId(state.draft?.id ?? null);

    if (state.draft) {
      setTo(state.draft.to.join(", "));
      setCc(state.draft.cc.join(", "));
      setBcc(state.draft.bcc.join(", "));
      setShowCcBcc(state.draft.cc.length > 0 || state.draft.bcc.length > 0);
      setSubject(state.draft.subject);
      setBody(state.draft.bodyPlain);
      return;
    }

    const target = conversation && conversation.id === state.conversationId ? conversation : null;
    if (!target) {
      setTo("");
      setCc("");
      setBcc("");
      setSubject("");
      setBody("");
      return;
    }

    const lastIncoming = [...target.messages].reverse().find((message) => !message.isFromOwner);
    if (kind === "reply" && lastIncoming) {
      setTo(lastIncoming.from.email);
      setCc("");
      setBcc("");
    } else if (kind === "reply-all" && lastIncoming) {
      const others = lastIncoming.to
        .map((participant) => participant.email)
        .filter((email) => email !== target.accountEmailAddress);
      setTo([lastIncoming.from.email, ...others].join(", "));
      setCc(lastIncoming.cc.map((participant) => participant.email).join(", "));
      setBcc("");
    } else {
      setTo("");
      setCc("");
      setBcc("");
    }
    const baseSubject = target.subject.replace(/^(re|fwd):\s*/i, "");
    setSubject(`${SUBJECT_PREFIX[kind as "reply" | "reply-all" | "forward"] ?? ""}${baseSubject}`);
    setBody(kind === "forward" ? `${buildQuote(target)}${buildFullThread(target)}` : buildQuote(target).replace(/^\n+/, "\n"));
    setShowCcBcc(kind === "reply-all" && Boolean(lastIncoming?.cc.length));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prefill once per compose open
  }, [state]);

  if (!state) return null;

  const toList = to.split(/[,;]/).map((item) => item.trim()).filter(Boolean);
  const ccList = cc.split(/[,;]/).map((item) => item.trim()).filter(Boolean);
  const bccList = bcc.split(/[,;]/).map((item) => item.trim()).filter(Boolean);
  const canSend = toList.length > 0 && !sending;

  async function persistDraft(options: { scheduledAtIso?: string | null } = {}) {
    const result = await saveDraftAction({
      draftId: draftId ?? undefined,
      conversationId: state!.conversationId,
      composeKind: state!.kind,
      to: toList,
      cc: ccList,
      bcc: bccList,
      subject,
      bodyPlain: body,
      scheduledAtIso: options.scheduledAtIso ?? null,
    });
    if (result.ok && result.data) {
      setDraftId(result.data.draftId);
    } else {
      toast({ title: "Couldn't save draft", description: result.message, variant: "danger" });
    }
    return result;
  }

  async function handleSend() {
    if (!canSend) return;
    setSending(true);
    const saved = await persistDraft();
    if (!saved.ok) {
      setSending(false);
      return;
    }
    const result = await sendDraftAction(draftId!);
    setSending(false);
    if (!result.ok) {
      toast({ title: "Send failed", description: result.message, variant: "danger" });
      return;
    }
    toast({
      title: result.data?.alreadySent ? "Already sent" : "Sent",
      description: result.data?.alreadySent ? "Your earlier send went through — no duplicate was created." : undefined,
      variant: "success",
    });
    onSent(result.data?.conversationId ?? null);
  }

  async function handleAi(mode: string) {
    if (!state?.conversationId && mode === "draft") {
      toast({ title: "Open a conversation first", description: "AI drafting uses the thread as context.", variant: "info" });
      return;
    }
    setAiBusy(true);
    try {
      const response = await fetch("/api/inbox/ai/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: state?.conversationId,
          mode,
          draftText: mode === "draft" || mode === "follow-up" || mode === "meeting-invite" ? undefined : body,
        }),
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; text?: string; message?: string } | null;
      if (!payload?.ok || !payload.text) {
        toast({ title: "AI assist unavailable", description: payload?.message ?? "Try again in a moment.", variant: "danger" });
        return;
      }
      setBody(payload.text);
      toast({ title: "Draft updated", description: "Edit freely — nothing sends without you.", variant: "success" });
      bodyRef.current?.focus();
    } finally {
      setAiBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={kind === "to" ? "Compose message" : "Reply"}>
      <button type="button" className="absolute inset-0 bg-inverse/40 backdrop-blur-[2px]" aria-label="Close composer" onClick={() => onOpenChange(false)} />
      <div className="relative flex max-h-[92svh] w-full max-w-2xl animate-slide-up flex-col overflow-hidden rounded-t-2xl border border-border bg-background shadow-xl sm:rounded-2xl">
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
          <h2 className="text-sm font-semibold text-foreground">
            {kind === "to" ? "New message" : kind === "forward" ? "Forward" : "Reply"}
          </h2>
          <span className="ml-auto" />
          {draftId ? (
            <Tooltip content="Delete this draft">
              <Button variant="ghost" size="icon-sm" aria-label="Delete draft" onClick={() => setConfirmDeleteDraft(true)}>
                <Trash2 aria-hidden="true" />
              </Button>
            </Tooltip>
          ) : null}
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => onOpenChange(false)}>
            <X aria-hidden="true" />
          </Button>
        </div>

        {/* Recipients + subject */}
        <div className="shrink-0 space-y-1.5 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-right text-xs font-medium text-muted-foreground">To</span>
            <Input
              aria-label="Recipients"
              placeholder="name@company.com, more@company.com"
              className="h-8 border-transparent bg-transparent px-1 text-[13px] shadow-none focus-visible:border-border focus-visible:bg-background"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
            {!showCcBcc ? (
              <button type="button" onClick={() => setShowCcBcc(true)} className="shrink-0 rounded p-1 text-2xs font-medium text-brand-600 transition-colors hover:bg-brand-50">
                Cc/Bcc
              </button>
            ) : null}
          </div>
          {showCcBcc ? (
            <>
              <div className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-right text-xs font-medium text-muted-foreground">Cc</span>
                <Input aria-label="Cc" className="h-8 border-transparent bg-transparent px-1 text-[13px] shadow-none focus-visible:border-border focus-visible:bg-background" value={cc} onChange={(event) => setCc(event.target.value)} />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-right text-xs font-medium text-muted-foreground">Bcc</span>
                <Input aria-label="Bcc" className="h-8 border-transparent bg-transparent px-1 text-[13px] shadow-none focus-visible:border-border focus-visible:bg-background" value={bcc} onChange={(event) => setBcc(event.target.value)} />
              </div>
            </>
          ) : null}
          <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-right text-xs font-medium text-muted-foreground">Subject</span>
            <Input
              aria-label="Subject"
              placeholder="Subject"
              className="h-8 border-transparent bg-transparent px-1 text-[13px] font-medium shadow-none focus-visible:border-border focus-visible:bg-background"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
          </div>
        </div>

        {/* Body */}
        <textarea
          ref={bodyRef}
          aria-label="Message body"
          placeholder="Write your message… ⌘+Enter sends."
          className="min-h-[180px] flex-1 resize-none px-4 py-3 text-[13px] leading-relaxed text-foreground outline-none placeholder:text-subtle-foreground"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              handleSend();
            }
          }}
        />

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-surface px-4 py-2.5">
          <Button size="sm" loading={sending} disabled={!canSend} onClick={handleSend}>
            {sending ? null : <Send aria-hidden="true" />}
            Send
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" disabled={aiBusy}>
                {aiBusy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
                AI assist
                <ChevronDown className="size-3.5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuLabel>Write</DropdownMenuLabel>
              <DropdownMenuItem onClick={() => handleAi("draft")}>Draft a reply from the thread</DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleAi("follow-up")}>Write a follow-up nudge</DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleAi("meeting-invite")}>Suggest a meeting invite</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Transform your text</DropdownMenuLabel>
              <DropdownMenuItem onClick={() => handleAi("professional")} disabled={!body}>Make professional</DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleAi("friendly")} disabled={!body}>Make friendly</DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleAi("concise")} disabled={!body}>Make concise</DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleAi("expand")} disabled={!body}>Expand</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button variant="ghost" size="sm" onClick={() => persistDraft().then((result) => {
            if (result.ok) toast({ title: "Draft saved", variant: "success" });
          })}>
            Save draft
          </Button>

          <div className="ml-auto flex items-center gap-2">
            <input
              type="datetime-local"
              aria-label="Schedule send time"
              className="h-8 rounded-lg border border-border-strong bg-background px-2 text-xs text-foreground"
              value={scheduleAt}
              onChange={(event) => setScheduleAt(event.target.value)}
            />
            <Tooltip content="Sends automatically at the chosen time (dispatched on your next inbox visit — a background worker in production).">
              <Button
                variant="outline"
                size="sm"
                disabled={!canSend || !scheduleAt}
                onClick={async () => {
                  const result = await persistDraft({ scheduledAtIso: new Date(scheduleAt).toISOString() });
                  if (result.ok) {
                    toast({ title: "Scheduled", description: new Date(scheduleAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), variant: "success" });
                    onSent(null);
                  }
                }}
              >
                <CalendarClock aria-hidden="true" />
                Schedule
              </Button>
            </Tooltip>
          </div>
        </div>

        {accounts.length > 1 ? (
          <div className="flex shrink-0 items-center gap-2 border-t border-border px-4 py-1.5">
            <span className="text-2xs text-subtle-foreground">Sending from</span>
            <select
              aria-label="Sending account"
              className="h-6 rounded-md border border-border bg-background px-1.5 text-2xs text-foreground"
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
            >
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.displayName}
                </option>
              ))}
            </select>
            {accounts.find((account) => account.id === accountId)?.isDevelopment ? (
              <span className="text-2xs text-subtle-foreground">— sample data mailbox</span>
            ) : null}
          </div>
        ) : accounts[0]?.isDevelopment ? (
          <div className="shrink-0 border-t border-border px-4 py-1.5 text-2xs text-subtle-foreground">
            Sending from your development mailbox (sample data).
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmDeleteDraft}
        onOpenChange={setConfirmDeleteDraft}
        tone="danger"
        title="Delete this draft?"
        description="The draft is removed permanently. Sent messages are not affected."
        confirmLabel="Delete draft"
        onConfirm={async () => {
          if (draftId) await deleteDraftAction(draftId);
          setConfirmDeleteDraft(false);
          onSent(null);
        }}
      />
    </div>
  );
}

function buildFullThread(conversation: ConversationDetail): string {
  return conversation.messages
    .map((message) => {
      const header = `From: ${message.from.name} <${message.from.email}> — ${new Date(message.sentAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
      return `---------- Forwarded message ----------\n${header}\nSubject: ${conversation.subject}\n\n${message.bodyPlain}`;
    })
    .join("\n\n");
}
