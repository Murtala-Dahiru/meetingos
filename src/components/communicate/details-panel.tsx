"use client";

import * as React from "react";
import { Archive, ArchiveRestore, Camera, LogOut, MoreHorizontal, Pin, UserPlus, X } from "lucide-react";
import { FileIcon, FileViewer, VoicePlayer } from "@/components/communicate/attachments";
import { useChat, useChatClient } from "@/components/communicate/chat-provider";
import { AddPeopleDialog, CATEGORY_LABEL, Choice, InviteGuestDialog, VISIBILITY } from "@/components/communicate/create-dialogs";
import { MessageText } from "@/components/communicate/message-text";
import { ChatLink, go } from "@/components/communicate/nav";
import { PersonTrigger } from "@/components/people/person-popover";
import { conversationHref, ConversationMark, GuestTag, iconButton, ListTime, nameOfConversation, paneHeader, PersonAvatar, useClock } from "@/components/communicate/shared";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { SwitchRow } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { api, fileUrl, uploadFile } from "@/lib/communicate/client";
import { CHANNEL_CATEGORIES, FOREVER, formatBytes, isMuted, type ConversationDetail, type MemberView, type MessageView } from "@/lib/communicate/model";
import type { ConversationStore } from "@/lib/communicate/store";
import type { FileEntry } from "@/lib/server/communicate/files";
import type { InviteView } from "@/lib/server/communicate/guests";
import { cn } from "@/lib/utils";

export type DetailsTab = "about" | "people" | "files" | "pinned";
const TABS: { value: DetailsTab; label: string }[] = [{ value: "about", label: "About" }, { value: "people", label: "People" }, { value: "files", label: "Files" }, { value: "pinned", label: "Pinned" }];

export function DetailsPanel({ store, detail, tab, onTab, onClose }: { store: ConversationStore; detail: ConversationDetail; tab: DetailsTab; onTab: (tab: DetailsTab) => void; onClose: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={paneHeader}><h2 className="min-w-0 flex-1 truncate text-body font-semibold">{nameOfConversation(detail)}</h2><button type="button" className={iconButton} onClick={onClose} aria-label="Close details"><X aria-hidden="true" /></button></header>
      <div className="shrink-0 px-4 pt-3"><SegmentedControl aria-label="Details" options={TABS} value={tab} onValueChange={onTab} size="sm" className="flex [&>label]:flex-1 [&_span]:text-center" /></div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "about" ? <About store={store} detail={detail} /> : tab === "people" ? <People store={store} detail={detail} /> : tab === "files" ? <Files detail={detail} /> : <Pinned detail={detail} />}
      </div>
    </div>
  );
}

function useChange(store: ConversationStore, id: string) {
  const { toast } = useToast();
  return async (change: object, done?: string): Promise<boolean> => {
    const result = await api(`conversations/${id}`, { method: "PATCH", body: change });
    if (!result.ok) toast({ title: "Not saved", description: result.message, variant: "danger" });
    else if (done) toast({ title: done, variant: "success" });
    await store.loadDetail();
    return result.ok;
  };
}

/* ─── About ───────────────────────────────────────────────────────────────── */

function About({ store, detail }: { store: ConversationStore; detail: ConversationDetail }) {
  const client = useChatClient();
  const clock = useClock();
  const { toast } = useToast();
  const change = useChange(store, detail.id);
  const [editing, setEditing] = React.useState(false);
  const [asking, setAsking] = React.useState<"leave" | "archive" | null>(null);
  const manage = detail.can.manage;
  const muted = isMuted(detail);
  const seat = async (patch: Parameters<typeof client.updateSeat>[1]) => {
    const result = await client.updateSeat(detail.id, patch);
    if (!result.ok) toast({ title: "Not saved", description: result.message, variant: "danger" });
    await store.loadDetail();
  };
  const facts: [string, React.ReactNode][] = [
    ...(detail.topic && !editing ? [["Topic", detail.topic] as [string, string]] : []),
    ...(detail.description && !editing ? [["About", detail.description] as [string, string]] : []),
    ...(detail.kind === "channel" ? [["Visibility", VISIBILITY.find((entry) => entry.value === detail.visibility)!.label] as [string, string]] : []),
    ...(detail.space ? [["Space", detail.space.name] as [string, string]] : []),
    ["Organization", detail.organizationName],
    ...(detail.kind !== "direct" ? [["Created", `${clock.full(detail.createdAt)}${detail.createdByName ? ` by ${detail.createdByName}` : ""}`] as [string, string]] : []),
  ];
  return (
    <div className="space-y-6">
      {detail.kind !== "direct" ? (
        <div className="flex items-center gap-3">
          <ConversationMark item={detail} size="lg" />
          <p className="min-w-0 flex-1 truncate text-subtitle font-semibold">{nameOfConversation(detail)}</p>
          {manage && !editing ? <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Edit</Button> : null}
        </div>
      ) : null}
      {editing ? <EditForm store={store} detail={detail} onClose={() => setEditing(false)} /> : null}
      <dl className="space-y-3 text-[13px] leading-5">{facts.map(([label, value]) => <div key={label}><dt className="text-caption text-subtle-foreground">{label}</dt><dd className="whitespace-pre-wrap break-words">{value}</dd></div>)}</dl>
      {detail.joined ? (
        <section className="space-y-3">
          <h3 className="text-[13px] font-semibold">For you</h3>
          <Field label="Notify me about" htmlFor="chat-notify"><Choice value={detail.notify} onChange={(notify) => void seat({ notify: notify as "all" })} options={[{ value: "all", label: "Every message" }, { value: "mentions", label: "Mentions only" }, { value: "none", label: "Nothing" }]} /></Field>
          <SwitchRow id="chat-muted" title="Mute" description={muted && detail.mutedUntil !== FOREVER ? `Until ${clock.full(detail.mutedUntil!)}` : "No sounds, badges or notifications."} checked={muted} onCheckedChange={(on) => void seat({ mutedUntil: on ? FOREVER : null })} />
          <SwitchRow id="chat-pinned" title="Keep at the top of my list" checked={detail.pinned} onCheckedChange={(pinned) => void seat({ pinned })} />
        </section>
      ) : null}
      <div className="flex flex-col items-start gap-1 border-t pt-4">
        {manage && detail.kind !== "direct" ? <Button size="sm" variant="ghost" onClick={() => (detail.archived ? void change({ archived: false }, "Conversation reopened") : setAsking("archive"))}>{detail.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}{detail.archived ? "Reopen for everybody" : "Archive for everybody"}</Button> : null}
        {detail.can.leave ? <Button size="sm" variant="ghost" className="text-danger-700 hover:text-danger-700" onClick={() => setAsking("leave")}><LogOut aria-hidden="true" />Leave</Button> : null}
      </div>
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        title={asking === "leave" ? `Leave ${nameOfConversation(detail)}?` : `Archive ${nameOfConversation(detail)}?`}
        description={asking === "leave" ? (detail.visibility === "public" && detail.kind === "channel" ? "You can join again at any time." : "Somebody in it has to add you again if you want to come back.") : "Everybody can still read it, but nobody can write. You can reopen it later."}
        confirmLabel={asking === "leave" ? "Leave" : "Archive"}
        tone={asking === "leave" ? "danger" : "default"}
        onConfirm={async () => {
          const what = asking;
          setAsking(null);
          if (what === "archive") return void change({ archived: true }, "Conversation archived");
          const result = await api(`conversations/${detail.id}/people/me`, { method: "DELETE" });
          if (!result.ok) return toast({ title: "Couldn't leave", description: result.message, variant: "danger" });
          go("/communicate");
          void client.refreshList();
        }}
      />
    </div>
  );
}

function EditForm({ store, detail, onClose }: { store: ConversationStore; detail: ConversationDetail; onClose: () => void }) {
  const change = useChange(store, detail.id);
  const { toast } = useToast();
  const channel = detail.kind === "channel";
  const [form, setForm] = React.useState({ name: detail.kind === "group" && !detail.createdByName ? "" : detail.title, topic: detail.topic, description: detail.description, visibility: detail.visibility, category: detail.category, postingPolicy: detail.postingPolicy, invitePolicy: detail.invitePolicy, isDefault: detail.isDefault });
  const [busy, setBusy] = React.useState(false);
  const picker = React.useRef<HTMLInputElement>(null);
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));
  async function save() {
    // Only what was changed: somebody else may be editing the rest.
    const before: Record<string, unknown> = { name: detail.title, topic: detail.topic, description: detail.description, visibility: detail.visibility, category: detail.category, postingPolicy: detail.postingPolicy, invitePolicy: detail.invitePolicy, isDefault: detail.isDefault };
    const changed = Object.fromEntries(Object.entries(form).filter(([key, value]) => before[key] !== value));
    if (Object.keys(changed).length === 0) return onClose();
    setBusy(true);
    const saved = await change(changed);
    setBusy(false);
    if (saved) onClose();
  }
  async function picture(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    const uploaded = await uploadFile(detail.id, file, file.name, { purpose: "image" });
    if (uploaded.ok) await change({ imageFileId: uploaded.data.id });
    else toast({ title: "Picture not saved", description: uploaded.message, variant: "danger" });
    setBusy(false);
  }
  return (
    <form className="space-y-4 rounded-xl bg-surface p-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="flex gap-2">
        <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(event) => { void picture(event.target.files?.[0]); event.target.value = ""; }} />
        <Button size="sm" variant="outline" onClick={() => picker.current?.click()} disabled={busy}><Camera aria-hidden="true" />{detail.imageUrl ? "Change picture" : "Add picture"}</Button>
        {detail.imageUrl ? <Button size="sm" variant="ghost" onClick={() => void change({ imageFileId: null })} disabled={busy}>Remove</Button> : null}
      </div>
      <Field label="Name" htmlFor="chat-edit-name"><Input value={form.name} onChange={(event) => set({ name: event.target.value })} maxLength={80} /></Field>
      <Field label="Topic" htmlFor="chat-edit-topic" optional><Input value={form.topic} onChange={(event) => set({ topic: event.target.value })} maxLength={250} /></Field>
      <Field label="About" htmlFor="chat-edit-about" optional><Textarea value={form.description} onChange={(event) => set({ description: event.target.value })} maxLength={500} rows={2} className="min-h-16" /></Field>
      {channel ? (
        <>
          <Field label="Who can see it" htmlFor="chat-edit-visibility" description={detail.visibility === "private" ? "A private channel stays private." : VISIBILITY.find((entry) => entry.value === form.visibility)!.hint}><Choice disabled={detail.visibility === "private"} value={form.visibility} onChange={(value) => set({ visibility: value as typeof form.visibility })} options={VISIBILITY} /></Field>
          <Field label="Kind" htmlFor="chat-edit-kind"><Choice value={form.category} onChange={(value) => set({ category: value as typeof form.category })} options={CHANNEL_CATEGORIES.map((value) => ({ value, label: CATEGORY_LABEL[value] }))} /></Field>
        </>
      ) : null}
      <SwitchRow id="chat-edit-post" title="Only admins can write" checked={form.postingPolicy === "admins"} onCheckedChange={(on) => set({ postingPolicy: on ? "admins" : "everyone" })} />
      <SwitchRow id="chat-edit-invite" title="Only admins can add people" checked={form.invitePolicy === "admins"} onCheckedChange={(on) => set({ invitePolicy: on ? "admins" : "everyone" })} />
      {channel && form.visibility === "public" ? <SwitchRow id="chat-edit-default" title="New members join automatically" checked={form.isDefault} onCheckedChange={(isDefault) => set({ isDefault })} /> : null}
      <div className="flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button><Button size="sm" type="submit" loading={busy}>Save</Button></div>
    </form>
  );
}

/* ─── People ──────────────────────────────────────────────────────────────── */

function People({ store, detail }: { store: ConversationStore; detail: ConversationDetail }) {
  const me = useChat((chat) => chat.me);
  const { toast } = useToast();
  const [dialog, setDialog] = React.useState<"add" | "guest" | null>(null);
  const [removing, setRemoving] = React.useState<MemberView | null>(null);
  const [query, setQuery] = React.useState("");
  const [invites, setInvites] = React.useState<InviteView[]>([]);
  const mayInvite = detail.can.inviteGuests;
  const loadInvites = React.useCallback(async () => {
    if (!mayInvite) return;
    const result = await api<InviteView[]>(`guests?conversation=${detail.id}`);
    if (result.ok) setInvites(result.data.filter((invite) => invite.status === "pending"));
  }, [detail.id, mayInvite]);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads after mount (async fetch)
    void loadInvites();
  }, [loadInvites]);
  const act = async (work: ReturnType<typeof api>, done?: string) => {
    const result = await work;
    toast(result.ok ? { title: done ?? "Saved" } : { title: "That didn't work", description: result.message, variant: "danger" });
    await Promise.all([store.loadDetail(), loadInvites()]);
  };
  const shown = detail.members.filter((member) => member.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="space-y-4">
      {detail.can.addPeople || mayInvite ? (
        <div className="flex flex-wrap gap-2">
          {detail.can.addPeople ? <Button size="sm" variant="secondary" onClick={() => setDialog("add")}><UserPlus aria-hidden="true" />Add people</Button> : null}
          {mayInvite ? <Button size="sm" variant="outline" onClick={() => setDialog("guest")}>Invite a guest</Button> : null}
        </div>
      ) : null}
      {detail.members.length > 12 ? <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find somebody" aria-label="Find somebody" /> : null}
      <ul className="-mx-2">
        {shown.map((member) => {
          const canChange = detail.can.manage && detail.kind !== "direct" && member.id !== me;
          return (
            <li key={member.id} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2 py-1.5">
              <PersonTrigger person={`u_${member.id}`} name={member.name} tabIndex={-1} className="rounded-full"><PersonAvatar id={member.id} name={member.name} /></PersonTrigger>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-[13px] font-medium"><PersonTrigger person={`u_${member.id}`} name={member.name} className="min-w-0 truncate underline-offset-4 hover:underline">{member.name}{member.id === me ? " (you)" : ""}</PersonTrigger>{member.guest ? <GuestTag company={member.company} /> : null}</p>
                {member.email ? <p className="truncate text-caption text-muted-foreground">{member.email}</p> : null}
              </div>
              {member.role === "admin" && detail.kind !== "direct" ? <span className="text-caption text-muted-foreground">Admin</span> : null}
              {canChange ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><button type="button" className={iconButton} aria-label={`Options for ${member.name}`}><MoreHorizontal aria-hidden="true" /></button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {member.guest ? null : <DropdownMenuItem onSelect={() => void act(api(`conversations/${detail.id}/people/${member.id}`, { method: "PATCH", body: { role: member.role === "admin" ? "member" : "admin" } }), member.role === "admin" ? `${member.name} is no longer an admin` : `${member.name} is an admin now`)}>{member.role === "admin" ? "Remove admin rights" : "Make admin"}</DropdownMenuItem>}
                    <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(member)}>Remove from conversation</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </li>
          );
        })}
      </ul>
      {invites.length ? (
        <section><h3 className="text-[13px] font-semibold">Invited guests</h3>
          <ul className="mt-1.5 space-y-2">{invites.map((invite) => <li key={invite.id} className="flex items-center gap-2 text-[13px]"><span className="min-w-0 flex-1"><span className="block truncate">{invite.email}</span><span className="block text-caption text-muted-foreground">Link works until {new Date(invite.expiresAt).toLocaleDateString()}</span></span><Button size="xs" variant="ghost" onClick={() => void act(api(`guests/${invite.id}?invite=1`, { method: "DELETE" }), "Invitation withdrawn")}>Withdraw</Button></li>)}</ul>
        </section>
      ) : null}
      {dialog === "add" ? <AddPeopleDialog conversationId={detail.id} title={nameOfConversation(detail)} exclude={detail.members.map((member) => member.id)} onClose={() => setDialog(null)} onAdded={() => void store.loadDetail()} /> : null}
      {dialog === "guest" ? <InviteGuestDialog target={{ conversationId: detail.id }} title={nameOfConversation(detail)} onClose={() => setDialog(null)} onInvited={() => void loadInvites()} /> : null}
      <ConfirmDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} title={`Remove ${removing?.name}?`} description="They lose access to the messages and files here at once. What they wrote stays." confirmLabel="Remove" tone="danger" onConfirm={() => { const member = removing!; setRemoving(null); void act(api(`conversations/${detail.id}/people/${member.id}`, { method: "DELETE" }), `${member.name} was removed`); }} />
    </div>
  );
}

/* ─── Files and pins ──────────────────────────────────────────────────────── */

function Files({ detail }: { detail: ConversationDetail }) {
  const { toast } = useToast();
  const [kind, setKind] = React.useState<"media" | "documents" | "audio">("media");
  const [state, setState] = React.useState<{ kind: string; files: FileEntry[]; hasMore: boolean; problem?: string } | null>(null);
  const [open, setOpen] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState<FileEntry | null>(null);
  const load = React.useCallback(async (before?: string) => {
    const result = await api<{ files: FileEntry[]; hasMore: boolean }>(`conversations/${detail.id}/library?view=files&kind=${kind}${before ? `&before=${encodeURIComponent(before)}` : ""}`);
    setState((current) => (result.ok ? { kind, files: before && current ? [...current.files, ...result.data.files] : result.data.files, hasMore: result.data.hasMore } : { kind, files: current?.files ?? [], hasMore: false, problem: result.message }));
  }, [detail.id, kind]);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads after mount (async fetch)
    void load();
  }, [load]);
  const ready = state?.kind === kind ? state : null;
  return (
    <div className="space-y-4">
      <SegmentedControl aria-label="Kind of files" size="sm" value={kind} onValueChange={setKind} options={[{ value: "media", label: "Pictures and video" }, { value: "documents", label: "Documents" }, { value: "audio", label: "Audio" }]} />
      {!ready ? <div className="grid grid-cols-3 gap-1.5">{[1, 2, 3].map((item) => <Skeleton key={item} className="aspect-square rounded-lg" />)}</div> : null}
      {ready?.problem ? <p role="alert" className="text-[13px] text-danger-700">{ready.problem}</p> : null}
      {ready && !ready.problem && ready.files.length === 0 ? <p className="py-8 text-center text-[13px] text-muted-foreground">Nothing here yet.</p> : null}
      {ready && kind === "media" ? (
        <ul className="grid grid-cols-3 gap-1.5">
          {ready.files.map((file) => (
            <li key={file.id}>
              <button type="button" onClick={() => setOpen(file.id)} aria-label={`Open ${file.name}`} className="block aspect-square w-full overflow-hidden rounded-lg border bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
                {file.preview === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element -- private file behind a short-lived redirect
                  <img src={fileUrl(file.id)} alt="" loading="lazy" className="size-full object-cover" />
                ) : <span className="flex size-full items-center justify-center p-2 text-center text-caption">{file.name}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {ready && kind !== "media" ? (
        <ul className="space-y-1">
          {ready.files.map((file) => file.purpose === "voice" ? (
            <li key={file.id} className="py-1"><p className="mb-1 text-caption text-muted-foreground">{file.uploaderName}, <ListTime iso={file.createdAt} /></p><VoicePlayer file={file} /></li>
          ) : (
            <li key={file.id} className="flex min-h-11 items-center gap-3">
              <FileIcon name={file.name} className="text-muted-foreground" />
              <div className="min-w-0 flex-1"><a href={fileUrl(file.id, true)} download className="block truncate rounded-sm text-[13px] font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">{file.name}</a><p className="truncate text-caption text-muted-foreground">{formatBytes(file.sizeBytes)}, {file.uploaderName}, <ListTime iso={file.createdAt} /></p></div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><button type="button" className={iconButton} aria-label={`Options for ${file.name}`}><MoreHorizontal aria-hidden="true" /></button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => go(conversationHref(detail.id, { message: file.messageId, thread: file.threadRootId }))}>Show in conversation</DropdownMenuItem>
                  {file.mine || detail.can.deleteAny ? <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(file)}>Delete file</DropdownMenuItem> : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      ) : null}
      {ready?.hasMore ? <Button size="sm" variant="ghost" onClick={() => void load(ready.files.at(-1)!.createdAt)}>Show more</Button> : null}
      <FileViewer files={(ready?.files ?? []).filter((file) => file.preview && file.preview !== "audio")} openId={open} onOpen={setOpen} />
      <ConfirmDialog open={removing !== null} onOpenChange={(value) => !value && setRemoving(null)} title={`Delete ${removing?.name}?`} description="It disappears for everybody and can't be brought back." confirmLabel="Delete" tone="danger" onConfirm={async () => { const file = removing!; setRemoving(null); const result = await api(`files/${file.id}`, { method: "DELETE" }); if (!result.ok) toast({ title: "Not deleted", description: result.message, variant: "danger" }); void load(); }} />
    </div>
  );
}

function Pinned({ detail }: { detail: ConversationDetail }) {
  const me = useChat((chat) => chat.me);
  const [state, setState] = React.useState<{ rows?: MessageView[]; problem?: string }>({});
  React.useEffect(() => {
    void api<MessageView[]>(`conversations/${detail.id}/library?view=pins`).then((result) => setState(result.ok ? { rows: result.data } : { problem: result.message }));
  }, [detail.id, detail.revision]);
  if (!state.rows) return <p className="text-[13px] text-muted-foreground">{state.problem ?? "Loading…"}</p>;
  if (state.rows.length === 0) return <p className="flex flex-col items-center gap-2 py-8 text-center text-[13px] leading-5 text-muted-foreground"><Pin className="size-5" aria-hidden="true" />Pin a message to keep it within reach for everybody.</p>;
  return (
    <ul className="space-y-4">
      {state.rows.map((message) => (
        <li key={message.id}>
          <p className="flex items-baseline gap-2 text-[13px]"><span className="font-semibold">{message.senderName}</span><ListTime iso={message.createdAt} className="text-caption text-subtle-foreground" /></p>
          {message.body ? <MessageText body={message.body} mentions={message.mentions} me={me} className="line-clamp-6 text-body" /> : <p className="text-body text-muted-foreground">{message.files.map((file) => file.name).join(", ")}</p>}
          <ChatLink href={conversationHref(detail.id, { message: message.id, thread: message.threadRootId })} className={cn("mt-0.5 inline-block rounded-sm text-caption font-medium text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60")}>Show in conversation</ChatLink>
        </li>
      ))}
    </ul>
  );
}
