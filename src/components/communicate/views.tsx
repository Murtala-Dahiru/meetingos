"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, AtSign, Bookmark, FolderOpen, Hash, Loader2, MessagesSquare, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Plus, Search, Sparkles, type LucideIcon } from "lucide-react";
import { Sources } from "@/components/communicate/ai-panel";
import { useCalls } from "@/components/communicate/call-layer";
import { useChat, useChatClient } from "@/components/communicate/chat-provider";
import { Choice, InviteGuestDialog, NewChannelDialog, VISIBILITY } from "@/components/communicate/create-dialogs";
import { MessageSkeleton } from "@/components/communicate/conversation-view";
import { MessageText } from "@/components/communicate/message-text";
import { ChatLink, go } from "@/components/communicate/nav";
import { PersonTrigger } from "@/components/people/person-popover";
import { ChannelIcon, conversationHref, GuestTag, iconButton, ListTime, nameOfConversation, paneHeader, PersonAvatar } from "@/components/communicate/shared";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DateField } from "@/components/ui/date-time";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account-context";
import { api } from "@/lib/communicate/client";
import { formatDuration, type CallView, type ChatViewId } from "@/lib/communicate/model";
import { fromLocalInput } from "@/lib/display-clock";
import type { AiPoint, AiSource } from "@/lib/server/communicate/ai";
import type { ChannelEntry } from "@/lib/server/communicate/conversations";
import type { GuestView, SpaceView } from "@/lib/server/communicate/guests";
import type { MessageHit, ThreadEntry } from "@/lib/server/communicate/search";
import { cn } from "@/lib/utils";

export function View({ id }: { id: ChatViewId }) {
  switch (id) {
    case "threads": return <Threads />;
    case "mentions": return <Hits view="mentions" title="Mentions" icon={AtSign} empty="When somebody mentions you with @, the message is listed here." />;
    case "saved": return <Hits view="saved" title="Saved" icon={Bookmark} empty="Save a message from its menu to find it here. Only you see your list." />;
    case "calls": return <Calls />;
    case "search": return <SearchView />;
    case "channels": return <Channels />;
    case "spaces": return <Spaces />;
  }
}

function Frame({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-1 flex-col">
      <header className={paneHeader}><button type="button" className={cn(iconButton, "-ml-1 md:hidden")} onClick={() => go("/communicate")} aria-label="All conversations"><ArrowLeft aria-hidden="true" /></button><h1 className="min-w-0 flex-1 truncate text-body font-semibold">{title}</h1>{action}</header>
      <div className="min-h-0 flex-1 overflow-y-auto"><div className="mx-auto max-w-3xl px-4 py-4 md:px-6">{children}</div></div>
    </section>
  );
}

/** Loads page by page and starts over when the address changes. */
function usePages<Row, Page extends { hasMore: boolean }>(path: string | null, rows: (page: Page) => Row[], next: (row: Row) => string) {
  const [state, setState] = React.useState<{ path: string; rows: Row[]; hasMore: boolean; busy: boolean; problem?: string } | null>(null);
  const pick = React.useRef({ rows, next });
  const load = React.useCallback(async (from?: Row) => {
    if (!path) return;
    setState((current) => (from && current ? { ...current, busy: true } : null));
    const result = await api<Page>(`${path}${from ? `&before=${encodeURIComponent(pick.current.next(from))}` : ""}`);
    setState((current) => (result.ok ? { path, rows: from && current ? [...current.rows, ...pick.current.rows(result.data)] : pick.current.rows(result.data), hasMore: result.data.hasMore, busy: false } : { path, rows: current?.rows ?? [], hasMore: false, busy: false, problem: result.message }));
  }, [path]);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads after mount (async fetch)
    void load();
  }, [load]);
  return { state: state?.path === path ? state : null, load };
}

function Pages<Row>({ pages, icon, empty, children }: { pages: ReturnType<typeof usePages<Row, { hasMore: boolean }>>; icon: LucideIcon; empty: string; children: (row: Row) => React.ReactNode }) {
  const { state, load } = pages;
  if (!state) return <div className="-mx-4"><MessageSkeleton rows={4} /></div>;
  if (state.problem && state.rows.length === 0) return <EmptyState title="That couldn't be loaded" description={state.problem} actions={<Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button>} />;
  if (state.rows.length === 0) return <EmptyState icon={icon} title="Nothing here yet" description={empty} />;
  return (
    <>
      <ul className="divide-y">{state.rows.map(children)}</ul>
      {state.hasMore ? <div className="pt-4 text-center"><Button size="sm" variant="outline" loading={state.busy} onClick={() => void load(state.rows.at(-1))}>Show more</Button></div> : null}
    </>
  );
}

/** One message out of its conversation, with where it is from. */
function Hit({ hit, terms = [], extra }: { hit: MessageHit; terms?: string[]; extra?: React.ReactNode }) {
  const me = useChat((chat) => chat.me);
  return (
    <li>
      <ChatLink href={conversationHref(hit.conversation.id, { message: hit.id, thread: hit.threadRootId })} className="-mx-2 flex gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60">
        <PersonAvatar id={hit.senderId} name={hit.senderName} presence={false} />
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline gap-2 text-[13px]"><span className="truncate font-semibold">{hit.senderName}</span><span className="truncate text-muted-foreground">{nameOfConversation(hit.conversation)}</span><ListTime iso={hit.createdAt} className="ml-auto shrink-0 text-caption text-subtle-foreground" /></p>
          {hit.body ? terms.length ? <p className="line-clamp-3 break-words text-body leading-[21px]"><Marked text={hit.body} hit={hit} terms={terms} /></p> : <div className="pointer-events-none line-clamp-4" inert><MessageText still body={hit.body} mentions={hit.mentions} me={me} className="text-body leading-[21px]" /></div> : null}
          {hit.files.length ? <p className="truncate text-caption text-muted-foreground">{hit.files.map((file) => file.name).join(", ")}</p> : null}
          {extra}
        </div>
      </ChatLink>
    </li>
  );
}

function Marked({ text, hit, terms }: { text: string; hit: MessageHit; terms: string[] }) {
  const plain = text.replace(/<@([A-Za-z0-9-]+)>/g, (_, id: string) => `@${hit.mentions.find((person) => person.id === id)?.name ?? "someone"}`).replace(/<!everyone>/g, "@everyone").replace(/\s+/g, " ");
  const pattern = new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu");
  // Starts near the first match, so the match is in view.
  const first = plain.search(pattern);
  const from = first > 120 ? first - 60 : 0;
  return <>{from ? "…" : ""}{plain.slice(from, from + 400).split(pattern).map((part, index) => (index % 2 ? <mark key={index} className="rounded-[3px] bg-warning-100 text-foreground">{part}</mark> : part))}</>;
}

type HitPage = { messages: MessageHit[]; hasMore: boolean };
const hitsOf = (page: HitPage) => page.messages;
const hitTime = (hit: MessageHit) => hit.createdAt;

function Hits({ view, title, icon, empty }: { view: string; title: string; icon: LucideIcon; empty: string }) {
  const pages = usePages<MessageHit, HitPage>(`search?view=${view}`, hitsOf, hitTime);
  return <Frame title={title}><Pages pages={pages} icon={icon} empty={empty}>{(hit) => <Hit key={hit.id} hit={hit} />}</Pages></Frame>;
}

function Threads() {
  const pages = usePages<ThreadEntry, { threads: ThreadEntry[]; hasMore: boolean }>("search?view=threads", (page) => page.threads, (row) => row.lastReplyAt ?? row.createdAt);
  return (
    <Frame title="Threads">
      <Pages pages={pages} icon={MessagesSquare} empty="Threads you started, answered or follow are listed here, the latest first.">
        {(row) => <Hit key={row.id} hit={{ ...row, threadRootId: row.id }} extra={<p className="mt-1 flex items-center gap-2 text-caption text-muted-foreground"><span className={cn(row.unreadReplies > 0 && "font-semibold text-brand-700")}>{row.unreadReplies > 0 ? `${row.unreadReplies} new` : `${row.replyCount} ${row.replyCount === 1 ? "reply" : "replies"}`}</span>{row.lastReplyAt ? <span>Last <ListTime iso={row.lastReplyAt} /></span> : null}{row.resolvedAt ? <span className="text-success-700">Resolved</span> : null}</p>} />}
      </Pages>
    </Frame>
  );
}

function Calls() {
  const me = useChat((chat) => chat.me);
  const calls = useCalls();
  const pages = usePages<CallView, { calls: CallView[]; hasMore: boolean }>("calls?", (page) => page.calls, (call) => call.createdAt);
  return (
    <Frame title="Calls">
      <Pages pages={pages} icon={Phone} empty="Call somebody with the phone button in a conversation. Your calls are listed here.">
        {(call) => {
          const mine = call.startedById === me;
          const seat = call.participants.find((person) => person.userId === me);
          const missed = !mine && (seat?.status === "missed" || call.status === "missed");
          const running = call.status === "ringing" || call.status === "active";
          const Icon = missed ? PhoneMissed : mine ? PhoneOutgoing : PhoneIncoming;
          const text = running ? "In progress" : missed ? "Missed" : call.status === "missed" ? "No answer" : call.status === "declined" || seat?.status === "declined" ? "Declined" : call.status === "cancelled" ? "Cancelled" : call.answeredAt && call.endedAt ? formatDuration((new Date(call.endedAt).getTime() - new Date(call.answeredAt).getTime()) / 1000) : "Ended";
          return (
            <li key={call.id} className="flex items-center gap-3 py-2.5">
              <Icon className={cn("size-[18px] shrink-0", missed ? "text-danger-700" : "text-subtle-foreground")} aria-hidden="true" />
              <div className="min-w-0 flex-1"><ChatLink href={conversationHref(call.conversationId)} className={cn("block truncate rounded-sm text-body font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60", missed && "text-danger-700")}>{call.title}</ChatLink><p className="text-caption text-muted-foreground">{call.media === "video" ? "Video call" : "Audio call"}, {text}</p></div>
              <ListTime iso={call.createdAt} className="shrink-0 text-caption text-subtle-foreground" />
              {running && call.id === calls.current?.id ? <span className="text-caption text-muted-foreground">You&apos;re in it</span> : running ? <Button size="xs" variant="live" onClick={() => void calls.join(call.id)}>Join</Button> : <button type="button" className={iconButton} disabled={calls.busy || calls.current !== null} onClick={() => void calls.start(call.conversationId, call.media)} aria-label={`Call ${call.title}`}><Phone aria-hidden="true" /></button>}
            </li>
          );
        }}
      </Pages>
    </Frame>
  );
}

/* ─── Search ──────────────────────────────────────────────────────────────── */

function SearchView() {
  const list = useChat((chat) => chat.list);
  const params = useSearchParams();
  const [text, setText] = React.useState(params.get("q") ?? "");
  const q = params.get("q") ?? "";
  const from = params.get("in") ?? "all";
  const has = params.get("has") ?? "any";
  const after = params.get("after") ?? "";
  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value && value !== "all" && value !== "any") next.set(key, value);
      else next.delete(key);
    }
    go(`/communicate/search?${next}`, true);
  };
  const query = new URLSearchParams({ q, ...(from !== "all" ? { in: from } : {}), ...(has !== "any" ? { has } : {}), ...(after ? { after: fromLocalInput(`${after}T00:00`)?.toISOString() ?? "" } : {}) });
  const ready = q.trim().length >= 2 || has !== "any";
  const pages = usePages<MessageHit, HitPage>(ready ? `search?${query}` : null, hitsOf, hitTime);
  return (
    <Frame title="Search">
      <form role="search" className="flex gap-2" onSubmit={(event) => { event.preventDefault(); update({ q: text.trim() }); }}>
        <div className="min-w-0 flex-1"><Input leadingIcon={<Search />} value={text} onChange={(event) => setText(event.target.value)} placeholder="Words in messages, or a file name" aria-label="Search messages" autoFocus /></div>
        <Button type="submit">Search</Button>
      </form>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Choice aria-label="Where" value={from} onChange={(value) => update({ in: value })} options={[{ value: "all", label: "Everywhere" }, ...(list ?? []).map((item) => ({ value: item.id, label: nameOfConversation(item) }))]} />
        <Choice aria-label="Kind" value={has} onChange={(value) => update({ has: value })} options={[{ value: "any", label: "All messages" }, { value: "file", label: "With files" }, { value: "link", label: "With links" }]} />
        <label className="col-span-2 flex items-center gap-2 text-[13px] text-muted-foreground sm:col-span-1">Since<span className="min-w-0 flex-1"><DateField value={after} onChange={(event) => update({ after: event.target.value })} /></span></label>
      </div>
      {q.trim().length >= 3 ? <AskAi key={q} question={q} /> : null}
      <div className="mt-4">{ready ? <Pages pages={pages} icon={Search} empty="Try fewer or other words. You only find messages you can read.">{(hit) => <Hit key={hit.id} hit={hit} terms={q.trim().split(/\s+/).filter(Boolean)} />}</Pages> : <EmptyState icon={Search} title="Search your conversations" description="Type at least two letters. You only find messages you can read." />}</div>
    </Frame>
  );
}

function AskAi({ question }: { question: string }) {
  const account = useAccount();
  const [state, setState] = React.useState<{ busy?: boolean; problem?: string; result?: { answer: AiPoint[]; related: AiSource[] } }>({});
  async function run() {
    setState({ busy: true });
    const result = await api<{ answer: AiPoint[]; related: AiSource[] }>("ai", { body: { task: "ask", question } });
    setState(result.ok ? { result: result.data } : { problem: result.message });
  }
  return (
    <div aria-live="polite" className="mt-4 rounded-xl bg-surface p-3.5">
      {state.result ? (
        <>
          <p className="text-[13px] font-semibold">Answer by AI</p>
          {state.result.answer.length ? <ul className="mt-1.5 space-y-2">{state.result.answer.map((point, index) => <li key={index} className="text-body leading-[21px]">{point.text}<Sources sources={point.sources} /></li>)}</ul> : <p className="mt-1 text-[13px] text-muted-foreground">Your messages don&apos;t answer this.</p>}
          <p className="mt-2 text-caption text-subtle-foreground">Only from messages you can read in {account?.activeOrganization.name}. It can be wrong: check the linked messages.</p>
        </>
      ) : state.busy ? <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Looking through your messages…</p>
        : <div className="flex flex-wrap items-center gap-3"><p className="min-w-0 flex-1 text-[13px] leading-5 text-muted-foreground">{state.problem ?? "Ask this as a question, and AI answers from the messages you can read."}</p><Button size="sm" variant="secondary" onClick={() => void run()}><Sparkles aria-hidden="true" />{state.problem ? "Try again" : "Ask AI"}</Button></div>}
    </div>
  );
}

/* ─── Channels ────────────────────────────────────────────────────────────── */

function Channels() {
  const client = useChatClient();
  const { toast } = useToast();
  const [query, setQuery] = React.useState("");
  const [state, setState] = React.useState<{ rows?: ChannelEntry[]; problem?: string }>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  React.useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const result = await api<ChannelEntry[]>(`channels?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
      if (!controller.signal.aborted) setState(result.ok ? { rows: result.data } : { problem: result.message });
    }, query ? 200 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  async function join(row: ChannelEntry) {
    setBusy(row.id);
    const result = await api(`conversations/${row.id}/me`, { body: { do: "join" } });
    setBusy(null);
    if (!result.ok) return toast({ title: "Couldn't join", description: result.message, variant: "danger" });
    void client.refreshList();
    go(conversationHref(row.id));
  }
  return (
    <Frame title="Channels" action={<Button size="sm" variant="secondary" onClick={() => setCreating(true)}><Plus aria-hidden="true" />New channel</Button>}>
      <Input leadingIcon={<Search />} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a channel" aria-label="Find a channel" />
      {state.problem ? <p role="alert" className="py-6 text-center text-[13px] text-danger-700">{state.problem}</p> : null}
      {!state.rows && !state.problem ? <div className="-mx-4 pt-4"><MessageSkeleton rows={4} /></div> : null}
      {state.rows?.length === 0 ? <EmptyState icon={Hash} title={query ? "No channel found" : "No channels yet"} description={query ? "Private channels only show up for the people in them." : "Create one for a team, a project or a topic."} /> : null}
      <ul className="mt-2 divide-y">
        {state.rows?.map((row) => {
          const readable = row.joined || row.visibility === "public";
          return (
            <li key={row.id} className="flex items-center gap-3 py-3">
              <ChannelIcon visibility={row.visibility} category={row.category} className="text-subtle-foreground" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-body font-medium">{readable ? <ChatLink href={conversationHref(row.id)} className="truncate rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">{row.name}</ChatLink> : <span className="truncate">{row.name}</span>}{row.archived ? <span className="shrink-0 rounded-[5px] bg-surface-strong px-1.5 text-2xs text-muted-foreground">Archived</span> : null}</p>
                <p className="line-clamp-2 text-[13px] leading-5 text-muted-foreground">{[VISIBILITY.find((entry) => entry.value === row.visibility)!.label, `${row.memberCount} ${row.memberCount === 1 ? "person" : "people"}`].join(", ")}</p>
                {row.topic || row.description ? <p className="line-clamp-2 text-[13px] leading-5 text-muted-foreground">{row.topic || row.description}</p> : null}
              </div>
              {row.joined ? <span className="text-[13px] text-muted-foreground">Joined</span> : row.archived ? null : readable ? <Button size="sm" variant="outline" loading={busy === row.id} onClick={() => void join(row)}>Join</Button> : <span className="max-w-32 text-right text-caption text-muted-foreground">Ask one of its members to add you</span>}
            </li>
          );
        })}
      </ul>
      {creating ? <NewChannelDialog onClose={() => setCreating(false)} /> : null}
    </Frame>
  );
}

/* ─── Spaces and guests ───────────────────────────────────────────────────── */

const SPACE_KINDS = [{ value: "client", label: "Client" }, { value: "project", label: "Project" }, { value: "partner", label: "Partner" }, { value: "vendor", label: "Supplier" }];

function Spaces() {
  const { toast } = useToast();
  const role = useAccount()?.activeOrganization.role;
  const admin = role === "owner" || role === "admin";
  const [spaces, setSpaces] = React.useState<{ rows?: SpaceView[]; problem?: string }>({});
  const [guests, setGuests] = React.useState<GuestView[] | null>(null);
  const [dialog, setDialog] = React.useState<{ what: "space" } | { what: "channel" | "invite"; space: SpaceView } | null>(null);
  const [removing, setRemoving] = React.useState<GuestView | null>(null);
  const load = React.useCallback(async () => {
    const [rows, people] = await Promise.all([api<SpaceView[]>("spaces"), admin ? api<GuestView[]>("guests") : null]);
    setSpaces(rows.ok ? { rows: rows.data } : { problem: rows.message });
    if (people?.ok) setGuests(people.data);
  }, [admin]);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads after mount (async fetch)
    void load();
  }, [load]);
  const close = () => {
    setDialog(null);
    void load();
  };
  return (
    <Frame title="Spaces and guests" action={admin ? <Button size="sm" variant="secondary" onClick={() => setDialog({ what: "space" })}><Plus aria-hidden="true" />New space</Button> : undefined}>
      <p className="max-w-prose text-[13px] leading-5 text-muted-foreground">A space keeps the channels for one client or project together. Guests invited to a space see its channels and nothing else of your organization.</p>
      {spaces.problem ? <p role="alert" className="py-6 text-[13px] text-danger-700">{spaces.problem}</p> : null}
      {spaces.rows?.filter((space) => !space.archived).length === 0 ? <EmptyState icon={FolderOpen} title="No spaces yet" description={admin ? "Create one for a client, then add channels and invite their people." : "An administrator can create one."} /> : null}
      <ul className="mt-4 space-y-6">
        {spaces.rows?.filter((space) => !space.archived).map((space) => (
          <li key={space.id}>
            <div className="flex flex-wrap items-center gap-2"><h2 className="min-w-0 truncate text-subtitle font-semibold">{space.name}</h2><span className="text-caption text-muted-foreground">{SPACE_KINDS.find((kind) => kind.value === space.kind)?.label}</span><span className="flex-1" />{admin ? <><Button size="xs" variant="ghost" onClick={() => setDialog({ what: "channel", space })}>Add channel</Button><Button size="xs" variant="ghost" disabled={space.channels.length === 0} title={space.channels.length === 0 ? "Add a channel first" : undefined} onClick={() => setDialog({ what: "invite", space })}>Invite a guest</Button></> : null}</div>
            {space.description ? <p className="text-[13px] text-muted-foreground">{space.description}</p> : null}
            {space.channels.length ? <ul className="mt-1.5">{space.channels.map((channel) => <li key={channel.id}>{channel.joined || channel.visibility === "public" ? <ChatLink href={conversationHref(channel.id)} className="-mx-2 flex min-h-9 items-center gap-2 rounded-lg px-2 text-[13px] font-medium hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"><ChannelIcon visibility={channel.visibility} className="text-subtle-foreground" />{channel.name}</ChatLink> : <span className="flex min-h-9 items-center gap-2 text-[13px] text-muted-foreground"><ChannelIcon visibility={channel.visibility} className="text-subtle-foreground" />{channel.name}</span>}</li>)}</ul> : <p className="mt-1.5 text-[13px] text-muted-foreground">No channels yet.</p>}
          </li>
        ))}
      </ul>
      {guests ? (
        <section className="mt-8 border-t pt-5">
          <h2 className="text-subtitle font-semibold">Guests</h2>
          {guests.length === 0 ? <p className="mt-1 text-[13px] text-muted-foreground">Nobody from outside has access.</p> : null}
          <ul className="mt-2 divide-y">{guests.map((guest) => <li key={guest.userId} className="flex items-center gap-3 py-2.5"><PersonTrigger person={`u_${guest.userId}`} name={guest.name} tabIndex={-1} className="rounded-full"><PersonAvatar id={guest.userId} name={guest.name} /></PersonTrigger><div className="min-w-0 flex-1"><p className="flex items-center gap-2 text-[13px] font-medium"><PersonTrigger person={`u_${guest.userId}`} name={guest.name} className="min-w-0 truncate underline-offset-4 hover:underline">{guest.name}</PersonTrigger><GuestTag company={guest.company} /></p><p className="truncate text-caption text-muted-foreground">{guest.email}{guest.conversations.length ? `, in ${guest.conversations.map((item) => item.name).join(", ")}` : ""}</p></div><Button size="xs" variant="ghost" className="text-danger-700 hover:text-danger-700" onClick={() => setRemoving(guest)}>End access</Button></li>)}</ul>
        </section>
      ) : null}
      {dialog?.what === "space" ? <NewSpaceDialog onClose={close} /> : null}
      {dialog?.what === "channel" ? <NewChannelDialog spaces={[dialog.space]} spaceId={dialog.space.id} onClose={close} /> : null}
      {dialog?.what === "invite" ? <InviteGuestDialog target={{ spaceId: dialog.space.id }} title={dialog.space.name} onClose={close} /> : null}
      <ConfirmDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} title={`End access for ${removing?.name}?`} description="They're removed from every conversation of this organization at once, and their open invitations stop working. What they wrote stays." confirmLabel="End access" tone="danger" onConfirm={async () => { const guest = removing!; setRemoving(null); const result = await api(`guests/${guest.userId}`, { method: "DELETE" }); toast(result.ok ? { title: `${guest.name} no longer has access` } : { title: "That didn't work", description: result.message, variant: "danger" }); void load(); }} />
    </Frame>
  );
}

function NewSpaceDialog({ onClose }: { onClose: () => void }) {
  const [form, setForm] = React.useState({ name: "", description: "", kind: "client" });
  const [state, setState] = React.useState<{ busy?: boolean; problem?: string }>({});
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>New space</DialogTitle><DialogDescription>For one client, project or partner.</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={async (event) => { event.preventDefault(); setState({ busy: true }); const result = await api("spaces", { body: form }); if (result.ok) onClose(); else setState({ problem: result.message }); }}>
          <Field label="Name" htmlFor="space-name" error={state.problem}><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength={80} required autoFocus /></Field>
          <Field label="Kind" htmlFor="space-kind"><Choice value={form.kind} onChange={(kind) => setForm({ ...form, kind })} options={SPACE_KINDS} /></Field>
          <Field label="About" htmlFor="space-about" optional><Textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={500} rows={2} className="min-h-16" /></Field>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={state.busy}>Create space</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
