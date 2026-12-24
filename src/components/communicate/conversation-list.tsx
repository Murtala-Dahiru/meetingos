"use client";

import * as React from "react";
import { AtSign, BellOff, Bookmark, ChevronDown, FolderOpen, Hash, Keyboard, ListFilter, MessagesSquare, MoreHorizontal, PenLine, Phone, Pin, Plus, Search, Settings2, SquarePen, X } from "lucide-react";
import { useChat, useChatClient, useWatch } from "@/components/communicate/chat-provider";
import { ChatLink, go } from "@/components/communicate/nav";
import { ChannelIcon, conversationHref, ConversationMark, iconButton, ListTime, paneHeader, PRESENCE_LABEL } from "@/components/communicate/shared";
import { StatusMenu } from "@/components/communicate/status-menu";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { FOREVER, isMuted, type ConversationSummary } from "@/lib/communicate/model";
import { useAccount } from "@/lib/account-context";
import { changeChatPrefs, useChatPrefs } from "@/lib/communicate/chat-prefs";
import { hasDraft, watchDrafts } from "@/lib/communicate/drafts";
import { useLocalState } from "@/lib/use-local-state";
import { cn } from "@/lib/utils";

const VIEWS = [
  { id: "threads", label: "Threads", icon: MessagesSquare },
  { id: "mentions", label: "Mentions", icon: AtSign },
  { id: "saved", label: "Saved", icon: Bookmark },
  { id: "calls", label: "Calls", icon: Phone },
] as const;

type Only = "all" | "people" | "channels" | "mentions" | "guests";
const ONLY: Record<Only, string> = { all: "Everything", people: "People and groups", channels: "Channels", mentions: "Mentions of me", guests: "With guests" };

const loud = (item: ConversationSummary) => (item.unread > 0 || item.markedUnread) && !isMuted(item);

export function ConversationList({ active, onNew, onSettings, onKeys, className }: { active: string | null; onNew: (what: "message" | "channel") => void; onSettings: () => void; onKeys: () => void; className?: string }) {
  const client = useChatClient();
  const list = useChat((chat) => chat.list);
  const problem = useChat((chat) => chat.listError);
  const badge = useChat((chat) => chat.badge);
  const connection = useChat((chat) => chat.connection);
  const [query, setQuery] = React.useState("");
  const [onlyUnread, setOnlyUnread] = React.useState(false);
  const [only, setOnly] = React.useState<Only>("all");
  const { channelOrder } = useChatPrefs();
  const [closed, setClosed] = useLocalState<string[]>("meetingos:chat-closed-sections", ["Archived"]);
  React.useEffect(() => client.wantList(), [client]);
  const direct = (list ?? []).filter((item) => item.kind === "direct");
  useWatch(direct.slice(0, 60).flatMap((item) => item.people[0]?.id ?? []));

  const term = query.trim().toLowerCase();
  const shown = (list ?? []).filter((item) => (term ? item.title.toLowerCase().includes(term) || item.people.some((person) => person.name.toLowerCase().includes(term)) : !item.hidden || loud(item)) && (!onlyUnread || loud(item) || item.id === active) && (only === "all" || (only === "people" ? item.kind !== "channel" : only === "channels" ? item.kind === "channel" : only === "guests" ? item.external : item.mentions > 0) || item.id === active));
  const open = shown.filter((item) => !item.archived);
  const rest = open.filter((item) => !item.pinned);
  const spaces = [...new Map(rest.filter((item) => item.space).map((item) => [item.space!.id, item.space!])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const sorted = (items: ConversationSummary[]) => (channelOrder === "recent" ? items : [...items].sort((a, b) => a.title.localeCompare(b.title)));
  const sections = [
    { name: "Pinned", items: open.filter((item) => item.pinned) },
    { name: "Channels", items: sorted(rest.filter((item) => item.kind === "channel" && !item.space)), add: "channel" as const },
    ...spaces.map((space) => ({ name: space.name, items: sorted(rest.filter((item) => item.space?.id === space.id)) })),
    { name: "Direct messages", items: rest.filter((item) => item.kind !== "channel" && !item.space), add: "message" as const },
    { name: "Archived", items: shown.filter((item) => item.archived) },
  ].filter((section) => section.items.length > 0 || ("add" in section && section.add && !term && !onlyUnread && only === "all"));

  return (
    <aside aria-label="Conversations" className={cn("flex min-h-0 flex-col", className)}>
      <header className={cn(paneHeader, "pr-2")}>
        <h1 className="min-w-0 flex-1 truncate text-subtitle font-semibold tracking-tight">Communicate</h1>
        <StatusMenu />
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" className={iconButton} aria-label="Communicate options"><MoreHorizontal aria-hidden="true" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => go("/communicate/channels")}><Hash aria-hidden="true" />Browse channels</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => go("/communicate/spaces")}><FolderOpen aria-hidden="true" />Spaces and guests</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onKeys} className="max-md:hidden" shortcut="Ctrl /"><Keyboard aria-hidden="true" />Keyboard shortcuts</DropdownMenuItem>
            <DropdownMenuItem onSelect={onSettings}><Settings2 aria-hidden="true" />Settings</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" className={iconButton} aria-label="New"><SquarePen aria-hidden="true" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onNew("message")}><PenLine aria-hidden="true" />New message</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onNew("channel")}><Hash aria-hidden="true" />New channel</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="flex shrink-0 items-center gap-1.5 px-3 pt-3">
        <form role="search" className="relative min-w-0 flex-1" onSubmit={(event) => { event.preventDefault(); if (term) go(`/communicate/search?q=${encodeURIComponent(query.trim())}`); }}>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground" aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => event.key === "Escape" && setQuery("")} placeholder="Find or search" aria-label="Find a conversation, or press Enter to search messages" className="h-9 w-full rounded-lg bg-surface-strong/70 pl-8 pr-8 text-base outline-none placeholder:text-subtle-foreground focus-visible:ring-2 focus-visible:ring-brand-500/60 md:h-8 md:text-[13px]" />
          {query ? <button type="button" onClick={() => setQuery("")} aria-label="Clear" className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-subtle-foreground hover:text-foreground"><X className="size-3.5" aria-hidden="true" /></button> : null}
        </form>
        <button type="button" aria-pressed={onlyUnread} onClick={() => setOnlyUnread(!onlyUnread)} className="h-9 shrink-0 rounded-lg px-2.5 text-[13px] font-medium text-muted-foreground hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 aria-pressed:bg-brand-50 aria-pressed:text-brand-700 md:h-8">Unread</button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" className={cn(iconButton, only !== "all" && "bg-brand-50 text-brand-700 hover:bg-brand-50 hover:text-brand-700")} aria-label={only === "all" ? "Filter and sort" : `Filter and sort, showing ${ONLY[only].toLowerCase()}`}><ListFilter aria-hidden="true" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Show</DropdownMenuLabel>
            {(Object.keys(ONLY) as Only[]).map((key) => <DropdownMenuCheckboxItem key={key} checked={only === key} onCheckedChange={() => setOnly(key)}>{ONLY[key]}</DropdownMenuCheckboxItem>)}
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Order of channels</DropdownMenuLabel>
            <DropdownMenuCheckboxItem checked={channelOrder === "name"} onCheckedChange={() => changeChatPrefs({ channelOrder: "name" })}>By name</DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={channelOrder === "recent"} onCheckedChange={() => changeChatPrefs({ channelOrder: "recent" })}>Latest first</DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {connection === "polling" ? <p role="status" className="shrink-0 px-4 pt-2 text-caption text-muted-foreground">Live updates are paused. New messages appear within seconds.</p> : null}
      <nav aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 pt-2">
        {term ? (
          <ChatLink href={`/communicate/search?q=${encodeURIComponent(query.trim())}`} className={cn(row, "mb-2 text-brand-700")}><Search className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">Search messages for “{query.trim()}”</span></ChatLink>
        ) : (
          <ul className="mb-3 space-y-px">
            {VIEWS.map(({ id, label, icon: Icon }) => {
              const count = id === "threads" ? badge.threads : 0;
              return (
                <li key={id}>
                  <ChatLink href={`/communicate/${id}`} aria-current={active === id ? "page" : undefined} className={cn(row, active === id && "bg-surface-strong text-foreground", count > 0 && "font-semibold text-foreground")}>
                    <Icon className={cn("size-4 shrink-0", active === id ? "text-brand-600" : "text-subtle-foreground")} aria-hidden="true" /><span className="flex-1">{label}</span>{count > 0 ? <Count value={count} strong /> : null}
                  </ChatLink>
                </li>
              );
            })}
          </ul>
        )}
        {!list ? (
          problem ? <div role="alert" className="space-y-3 px-2 py-6 text-center text-[13px] text-muted-foreground"><p>{problem}</p><Button size="sm" variant="outline" onClick={() => void client.refreshList(true)}>Try again</Button></div> : <ListSkeleton />
        ) : (
          sections.map((section) => {
            const folded = closed.includes(section.name) && !term;
            // A folded section still shows what is waiting in it.
            const items = folded ? section.items.filter((item) => loud(item) || item.id === active) : section.items;
            return (
              <section key={section.name} className="mb-3">
                <div className="group/section flex h-8 items-center pr-1 md:h-7">
                  <h2 className="min-w-0 flex-1">
                    <button type="button" aria-expanded={!folded} onClick={() => setClosed(folded ? closed.filter((name) => name !== section.name) : [...closed, section.name])} className="flex max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-caption font-medium text-subtle-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"><span className="truncate">{section.name}</span><ChevronDown className={cn("size-3.5 shrink-0 transition-transform", folded && "-rotate-90")} aria-hidden="true" /></button>
                  </h2>
                  {"add" in section && section.add ? <Tooltip content={section.add === "channel" ? "New channel" : "New message"}><button type="button" onClick={() => onNew(section.add!)} aria-label={section.add === "channel" ? "New channel" : "New message"} className="rounded-md p-1 text-subtle-foreground hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"><Plus className="size-4" aria-hidden="true" /></button></Tooltip> : null}
                </div>
                <ul className="space-y-px">{items.map((item) => <Row key={item.id} item={item} active={item.id === active} />)}</ul>
                {section.name === "Channels" && !folded && !term ? <ChatLink href="/communicate/channels" className={cn(row, "text-subtle-foreground")}><Hash className="size-4 shrink-0" aria-hidden="true" />Browse channels</ChatLink> : null}
              </section>
            );
          })
        )}
        {list && (onlyUnread || only !== "all") && open.length === 0 ? <div className="space-y-3 px-2 py-8 text-center text-[13px] text-muted-foreground"><p>{onlyUnread ? "You've read everything here." : "Nothing matches."}</p><Button size="xs" variant="ghost" onClick={() => { setOnly("all"); setOnlyUnread(false); }}>Show everything</Button></div> : null}
      </nav>
    </aside>
  );
}

const row = "group/row flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] font-medium text-muted-foreground transition-colors hover:bg-surface-strong/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60 md:min-h-8";

const Count = ({ value, strong }: { value: number; strong?: boolean }) => <span className={cn("min-w-[18px] shrink-0 rounded-full px-1.5 text-center text-2xs font-semibold leading-[18px] tabular-nums", strong ? "bg-brand-600 text-white" : "bg-surface-strong text-foreground")}>{value > 99 ? "99+" : value}<span className="sr-only"> new</span></span>;

function Row({ item, active }: { item: ConversationSummary; active: boolean }) {
  const client = useChatClient();
  const { toast } = useToast();
  const muted = isMuted(item);
  const waiting = loud(item);
  const typing = useChat((chat) => (chat.typing[item.id]?.length ?? 0) > 0);
  const person = item.kind === "direct" ? item.people[0] : undefined;
  const presence = useChat((chat) => (person ? chat.presence[person.id] : undefined));
  const change = async (patch: Parameters<typeof client.updateSeat>[1]) => {
    const result = await client.updateSeat(item.id, patch);
    if (!result.ok) toast({ title: "Not saved", description: result.message, variant: "danger" });
  };
  const two = item.kind !== "channel";
  const strong = item.kind === "direct" || item.mentions > 0;
  const owner = useAccount()?.id ?? "";
  const drafted = React.useSyncExternalStore(watchDrafts, () => hasDraft(owner, item.id), () => false);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | boolean>(false);
  const spot = typeof menu === "object" ? menu : null;
  return (
    <li
      className={cn("relative [content-visibility:auto]", two ? "[contain-intrinsic-size:auto_48px]" : "[contain-intrinsic-size:auto_32px]")}
      onContextMenu={(event) => {
        event.preventDefault();
        const box = event.currentTarget.getBoundingClientRect();
        setMenu({ x: event.clientX - box.x, y: event.clientY - box.y });
      }}
    >
      <ChatLink href={conversationHref(item.id)} data-conversation={item.id} data-waiting={waiting || undefined} aria-current={active ? "page" : undefined} className={cn(row, two && "min-h-[52px] py-1.5 md:min-h-12", active && "bg-surface-strong text-foreground", waiting && "text-foreground")}>
        {two ? <ConversationMark item={item} /> : <ChannelIcon visibility={item.visibility} category={item.category} className={active ? "text-brand-600" : "text-subtle-foreground"} />}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className={cn("truncate", waiting && "font-semibold", (two || active) && "text-foreground")}>{item.title}</span>
            {item.external ? <span className="size-1.5 shrink-0 rounded-full bg-warning-500" role="img" aria-label="With guests" title="With people from outside" /> : null}
            {presence?.statusEmoji ? <span title={presence.statusText} className="shrink-0 text-caption">{presence.statusEmoji}</span> : null}
            {item.pinned ? <Pin className="size-3 shrink-0 text-subtle-foreground" aria-label="Pinned" /> : null}
            {muted ? <BellOff className="size-3 shrink-0 text-subtle-foreground" aria-label="Muted" /> : null}
            {two && item.last ? <ListTime iso={item.last.at} className="ml-auto shrink-0 pl-1 text-2xs font-normal text-subtle-foreground md:group-hover/row:invisible" /> : null}
          </span>
          {two ? (
            <span className={cn("flex items-center gap-1.5 text-caption font-normal", waiting ? "text-foreground" : "text-muted-foreground")}>
              <span className="min-w-0 flex-1 truncate">{typing ? "Typing…" : !active && drafted ? <span className="text-brand-700">Draft</span> : item.last ? `${item.kind === "group" && item.last.senderName ? `${item.last.senderName.split(" ")[0]}: ` : ""}${item.last.preview}` : presence ? PRESENCE_LABEL[presence.state] : "No messages yet"}</span>
              {waiting ? item.unread > 0 ? <Count value={item.unread} strong={strong} /> : <span className="size-2 rounded-full bg-brand-600" role="img" aria-label="Marked as unread" /> : null}
            </span>
          ) : null}
        </span>
        {item.call ? <span className="flex shrink-0 items-center rounded-full bg-live-50 p-1 text-live-700" role="img" aria-label="Call in progress"><Phone className="size-3" /></span> : null}
        {!two && !active && drafted ? <PenLine className="size-3.5 shrink-0 text-brand-700" aria-label="Draft" /> : null}
        {!two && waiting ? item.mentions > 0 ? <Count value={item.mentions} strong /> : <Count value={item.unread} /> : null}
      </ChatLink>
      <DropdownMenu open={menu !== false} onOpenChange={setMenu}>
        {spot ? <DropdownMenuTrigger asChild><span aria-hidden="true" className="pointer-events-none absolute size-0" style={{ left: spot.x, top: spot.y }} /></DropdownMenuTrigger> : <DropdownMenuTrigger asChild><button type="button" aria-label={`Options for ${item.title}`} className={cn("absolute right-1 flex size-7 items-center justify-center rounded-md bg-surface-strong text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 group-hover/row:opacity-100 data-[state=open]:opacity-100 [@media(hover:hover)]:hover:opacity-100 [@media(hover:none)]:hidden", two ? "top-1" : "top-0.5")}><MoreHorizontal className="size-4" aria-hidden="true" /></button></DropdownMenuTrigger>}
        <DropdownMenuContent align="start" sideOffset={spot ? 2 : 6}>
          {waiting ? <DropdownMenuItem onSelect={() => void client.markRead(item.id)}>Mark as read</DropdownMenuItem> : <DropdownMenuItem onSelect={() => { if (active) go("/communicate"); void change({ markedUnread: true }); }}>Mark as unread</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => void change({ pinned: !item.pinned })}>{item.pinned ? "Unpin" : "Pin to the top"}</DropdownMenuItem>
          {muted ? <DropdownMenuItem onSelect={() => void change({ mutedUntil: null })}>Unmute</DropdownMenuItem> : (
            <>
              <DropdownMenuItem onSelect={() => void change({ mutedUntil: new Date(Date.now() + 3_600_000).toISOString() })}>Mute for an hour</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void change({ mutedUntil: FOREVER })}>Mute until I turn it back on</DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onSelect={() => { if (active) go("/communicate"); void change({ hidden: !item.hidden }); }}>{item.hidden ? "Show in the list" : "Hide until something new"}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

const ListSkeleton = () => <div aria-hidden="true" className="space-y-3 px-2 pt-2">{Array.from({ length: 7 }, (_, index) => <div key={index} className="flex items-center gap-2.5"><Skeleton className="size-8 rounded-full" /><div className="flex-1 space-y-1.5"><Skeleton className="h-3.5 w-1/2" /><Skeleton className="h-3 w-4/5" /></div></div>)}</div>;
