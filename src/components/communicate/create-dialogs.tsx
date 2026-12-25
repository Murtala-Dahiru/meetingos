"use client";

import { copyText } from "@/lib/copy";
import * as React from "react";
import { Copy, Link2 } from "lucide-react";
import { useChatClient } from "@/components/communicate/chat-provider";
import { go } from "@/components/communicate/nav";
import { PeoplePicker } from "@/components/communicate/people-picker";
import { conversationHref } from "@/components/communicate/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/communicate/client";
import { CHANNEL_CATEGORIES, channelName, type ChannelCategory, type PersonView, type Visibility } from "@/lib/communicate/model";

export const VISIBILITY: { value: Visibility; label: string; hint: string }[] = [
  { value: "public", label: "Public", hint: "Everybody in the organization can find, read and join it." },
  { value: "restricted", label: "Restricted", hint: "Everybody can see that it exists. Only invited people can read it." },
  { value: "private", label: "Private", hint: "Only invited people know about it. It can't be opened up later." },
];
export const CATEGORY_LABEL: Record<ChannelCategory, string> = { general: "General", department: "Department", project: "Project", announcement: "Announcements, only admins write", custom: "Other" };

/** One person opens a direct conversation, several make a group. */
export function NewMessageDialog({ onClose }: { onClose: () => void }) {
  const client = useChatClient();
  const [people, setPeople] = React.useState<PersonView[]>([]);
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  async function open() {
    if (people.length === 0) return;
    setBusy(true);
    const result = await api<{ id: string }>("conversations", { body: people.length === 1 ? { kind: "direct", userId: people[0]!.id } : { kind: "group", name, userIds: people.map((person) => person.id) } });
    setBusy(false);
    if (!result.ok) return setProblem(result.message);
    void client.refreshList();
    onClose();
    go(conversationHref(result.data.id));
  }
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>New message</DialogTitle><DialogDescription>Choose one person, or several to start a group.</DialogDescription></DialogHeader>
        <PeoplePicker picked={people} onChange={setPeople} />
        {people.length > 1 ? <Field label="Group name" htmlFor="chat-group-name" optional><Input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} /></Field> : null}
        {problem ? <p role="alert" className="text-[13px] text-danger-700">{problem}</p> : null}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={people.length === 0} loading={busy} onClick={() => void open()}>{people.length > 1 ? "Create group" : "Open conversation"}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

export function NewChannelDialog({ spaces = [], spaceId = null, onClose }: { spaces?: { id: string; name: string }[]; spaceId?: string | null; onClose: () => void }) {
  const client = useChatClient();
  const [form, setForm] = React.useState({ name: "", description: "", visibility: "public" as Visibility, category: "project" as ChannelCategory, spaceId });
  const [people, setPeople] = React.useState<PersonView[]>([]);
  const [step, setStep] = React.useState<"about" | "people">("about");
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const name = channelName(form.name);
  async function create() {
    setBusy(true);
    const result = await api<{ id: string }>("conversations", { body: { kind: "channel", ...form, name, userIds: people.map((person) => person.id) } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.message);
      return setStep("about");
    }
    void client.refreshList();
    onClose();
    go(conversationHref(result.data.id));
  }
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[calc(100svh-2rem)] max-w-md overflow-y-auto">
        <DialogHeader><DialogTitle>{step === "about" ? "New channel" : `Add people to #${name}`}</DialogTitle><DialogDescription>{step === "about" ? "A place for a team, a project or a topic." : "You can also do this later."}</DialogDescription></DialogHeader>
        {step === "about" ? (
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (name.length >= 2) setStep("people"); }}>
            <Field label="Name" htmlFor="channel-name" description={form.name && name !== form.name ? `Will be called #${name}` : undefined} error={problem}>
              <Input value={form.name} onChange={(event) => { setProblem(null); setForm({ ...form, name: event.target.value }); }} maxLength={60} autoFocus autoComplete="off" placeholder="website-launch" />
            </Field>
            <Field label="What is it for?" htmlFor="channel-description" optional><Textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={500} rows={2} className="min-h-16" /></Field>
            <Field label="Who can see it" htmlFor="channel-visibility" description={VISIBILITY.find((entry) => entry.value === form.visibility)!.hint}>
              <Choice value={form.visibility} onChange={(value) => setForm({ ...form, visibility: value as Visibility })} options={VISIBILITY} />
            </Field>
            <Field label="Kind" htmlFor="channel-category"><Choice value={form.category} onChange={(value) => setForm({ ...form, category: value as ChannelCategory })} options={CHANNEL_CATEGORIES.map((value) => ({ value, label: CATEGORY_LABEL[value] }))} /></Field>
            {spaces.length ? <Field label="Space" htmlFor="channel-space"><Choice value={form.spaceId ?? "none"} onChange={(value) => setForm({ ...form, spaceId: value === "none" ? null : value })} options={[{ value: "none", label: "No space" }, ...spaces.map((space) => ({ value: space.id, label: space.name }))]} /></Field> : null}
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={name.length < 2}>Next</Button></div>
          </form>
        ) : (
          <>
            <PeoplePicker picked={people} onChange={setPeople} />
            <div className="flex justify-between gap-2"><Button variant="ghost" onClick={() => setStep("about")}>Back</Button><Button loading={busy} onClick={() => void create()}>{people.length ? `Create with ${people.length + 1} people` : "Create channel"}</Button></div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function Choice({ id, value, onChange, options, disabled, ...rest }: { id?: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[]; disabled?: boolean; "aria-label"?: string }) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} {...rest}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

export function AddPeopleDialog({ conversationId, title, exclude, onClose, onAdded }: { conversationId: string; title: string; exclude: string[]; onClose: () => void; onAdded: () => void }) {
  const { toast } = useToast();
  const [people, setPeople] = React.useState<PersonView[]>([]);
  const [shareHistory, setShareHistory] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  async function add() {
    setBusy(true);
    const result = await api(`conversations/${conversationId}/people`, { body: { userIds: people.map((person) => person.id), shareHistory } });
    setBusy(false);
    if (!result.ok) return toast({ title: "Nobody was added", description: result.message, variant: "danger" });
    onAdded();
    onClose();
  }
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Add people to {title}</DialogTitle><DialogDescription>They&apos;re told, and can write right away.</DialogDescription></DialogHeader>
        <PeoplePicker picked={people} onChange={setPeople} exclude={exclude} />
        <label className="flex items-start gap-2.5 text-[13px] leading-5"><Checkbox className="mt-0.5" checked={shareHistory} onCheckedChange={(value) => setShareHistory(value === true)} /><span>Show them the earlier messages<span className="block text-caption text-muted-foreground">Guests never see what was written before they came.</span></span></label>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={people.length === 0} loading={busy} onClick={() => void add()}>Add{people.length > 1 ? ` ${people.length} people` : ""}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

export function InviteGuestDialog({ target, title, onClose, onInvited }: { target: { conversationId: string } | { spaceId: string }; title: string; onClose: () => void; onInvited?: () => void }) {
  const [form, setForm] = React.useState({ email: "", company: "", days: "7" });
  const [state, setState] = React.useState<{ busy?: boolean; problem?: string; link?: string }>({});
  const [copied, setCopied] = React.useState(false);
  async function invite() {
    setState({ busy: true });
    const result = await api<{ token: string }>("guests", { body: { email: form.email.trim(), company: form.company, days: Number(form.days), ...target } });
    if (!result.ok) return setState({ problem: result.message });
    onInvited?.();
    setState({ link: `${window.location.origin}/guest/${result.data.token}` });
  }
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Invite a guest to {title}</DialogTitle><DialogDescription>For clients and partners. A guest sees only this {"spaceId" in target ? "space" : "conversation"}, from the moment they join.</DialogDescription></DialogHeader>
        {state.link ? (
          <div className="space-y-3">
            <p className="text-[13px] leading-5">Send this link to <strong className="font-semibold">{form.email}</strong> yourself. It works once, only for that address, and is shown only now.</p>
            <div className="flex gap-2"><Input readOnly value={state.link} aria-label="Invitation link" onFocus={(event) => event.currentTarget.select()} className="font-mono text-xs" /><Button variant="secondary" onClick={() => void copyText(state.link!).then(setCopied)}><Copy aria-hidden="true" />{copied ? "Copied" : "Copy"}</Button></div>
            <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void invite(); }}>
            <Field label="Email" htmlFor="guest-email" error={state.problem}><Input type="email" required value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} autoFocus autoComplete="off" /></Field>
            <Field label="Company" htmlFor="guest-company" optional description="Shown next to their name."><Input value={form.company} onChange={(event) => setForm({ ...form, company: event.target.value })} maxLength={120} /></Field>
            <Field label="The link works for" htmlFor="guest-days"><Choice value={form.days} onChange={(days) => setForm({ ...form, days })} options={[{ value: "1", label: "1 day" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }]} /></Field>
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={state.busy}><Link2 aria-hidden="true" />Create link</Button></div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
