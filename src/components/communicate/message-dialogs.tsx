"use client";

import * as React from "react";
import { Search } from "lucide-react";
import { useChat, useChatClient } from "@/components/communicate/chat-provider";
import { go } from "@/components/communicate/nav";
import { conversationHref, ConversationMark, nameOfConversation, useClock } from "@/components/communicate/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/communicate/client";
import { decodeMentions, plainText } from "@/lib/communicate/format";
import type { MessageView } from "@/lib/communicate/model";
import { cn } from "@/lib/utils";

/** One of the person's conversations. */
export function ConversationPicker({ value, onChange, label }: { value: string | null; onChange: (id: string) => void; label: string }) {
  const client = useChatClient();
  const list = useChat((chat) => chat.list);
  const [query, setQuery] = React.useState("");
  React.useEffect(() => client.wantList(), [client]);
  const shown = (list ?? []).filter((item) => !item.archived && item.title.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 30);
  return (
    <>
      <Input leadingIcon={<Search />} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a conversation" aria-label="Find a conversation" />
      <div role="radiogroup" aria-label={label} className="-mx-2 max-h-56 overflow-y-auto">
        {shown.map((item) => (
          <button key={item.id} type="button" role="radio" aria-checked={value === item.id} onClick={() => onChange(item.id)} className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60", value === item.id ? "bg-brand-50 font-medium" : "hover:bg-surface")}>
            <ConversationMark item={item} size="sm" /><span className="truncate">{nameOfConversation(item)}</span>{item.external ? <span className="ml-auto shrink-0 text-caption text-warning-700">External</span> : null}
          </button>
        ))}
        {list && shown.length === 0 ? <p className="py-6 text-center text-[13px] text-muted-foreground">Nothing found.</p> : null}
      </div>
    </>
  );
}

export function ForwardDialog({ message, onClose }: { message: MessageView; onClose: () => void }) {
  const list = useChat((chat) => chat.list);
  const { toast } = useToast();
  const [to, setTo] = React.useState<string | null>(null);
  const [comment, setComment] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [clientId] = React.useState(() => crypto.randomUUID());
  const target = list?.find((item) => item.id === to);

  async function send() {
    if (!to) return;
    setBusy(true);
    const result = await api(`conversations/${message.conversationId}/messages/${message.id}`, { method: "PATCH", body: { do: "forward", to, clientId, comment } });
    setBusy(false);
    if (!result.ok) return toast({ title: "Not forwarded", description: result.message, variant: "danger" });
    onClose();
    toast({ title: `Forwarded to ${target ? nameOfConversation(target) : "the conversation"}`, action: { label: "Open", onClick: () => go(conversationHref(to)) } });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Forward message</DialogTitle>
          <DialogDescription className="line-clamp-2">{plainText(message.body, (id) => message.mentions.find((person) => person.id === id)?.name ?? "someone") || message.files.map((file) => file.name).join(", ")}</DialogDescription>
        </DialogHeader>
        <ConversationPicker value={to} onChange={setTo} label="Forward to" />
        <Textarea value={comment} onChange={(event) => setComment(event.target.value)} maxLength={2000} rows={2} className="min-h-16" placeholder="Add a comment (optional)" aria-label="Comment" />
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!to} loading={busy} onClick={() => void send()}>Forward</Button></div>
      </DialogContent>
    </Dialog>
  );
}

export function VersionsDialog({ message, onClose }: { message: MessageView; onClose: () => void }) {
  const clock = useClock();
  const [state, setState] = React.useState<{ rows?: { body: string; at: string }[]; problem?: string }>({});
  React.useEffect(() => {
    void api<{ body: string; at: string }[]>(`conversations/${message.conversationId}/messages/${message.id}?view=versions`).then((result) => setState(result.ok ? { rows: result.data } : { problem: result.message }));
  }, [message]);
  const text = (body: string) => decodeMentions(body, (id) => message.mentions.find((person) => person.id === id)?.name ?? "someone").text;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[80svh] max-w-lg overflow-y-auto" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Earlier versions</DialogTitle></DialogHeader>
        <ol className="space-y-4">
          <li><p className="text-caption font-medium text-muted-foreground">Now</p><p className="mt-0.5 whitespace-pre-wrap break-words text-body">{text(message.body)}</p></li>
          {state.rows?.map((row) => <li key={row.at}><p className="text-caption font-medium text-muted-foreground">Until {clock.full(row.at)}</p><p className="mt-0.5 whitespace-pre-wrap break-words text-body text-muted-foreground">{text(row.body)}</p></li>)}
        </ol>
        {!state.rows ? <p className="text-[13px] text-muted-foreground">{state.problem ?? "Loading…"}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
