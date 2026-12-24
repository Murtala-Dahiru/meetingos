"use client";

import * as React from "react";
import { ArrowDown, ArrowLeft, CalendarPlus, FileUp, Info, ListFilter, MoreHorizontal, Phone, RefreshCw, Search, Sparkles, Users, Video } from "lucide-react";
import { AiPanel } from "@/components/communicate/ai-panel";
import { useCalls } from "@/components/communicate/call-layer";
import { useChat, useChatClient, useConversation, useWatch } from "@/components/communicate/chat-provider";
import { Composer, type ComposerHandle } from "@/components/communicate/composer";
import { FindBar } from "@/components/communicate/find-bar";
import { DetailsPanel } from "@/components/communicate/details-panel";
import { MeetingDialog } from "@/components/communicate/meeting-dialog";
import { MessageItem, OutgoingItem } from "@/components/communicate/message-item";
import { go } from "@/components/communicate/nav";
import { PersonTrigger } from "@/components/people/person-popover";
import { conversationHref, ConversationMark, dayName, iconButton, nameOfConversation, paneHeader, PersonAvatar, PRESENCE_LABEL, sameDay } from "@/components/communicate/shared";
import { ThreadPanel } from "@/components/communicate/thread-panel";
import { useMessageActions } from "@/components/communicate/use-message-actions";
import { useMediaQuery, useNow } from "@/components/inbox/shared";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { useAccount } from "@/lib/account-context";
import { api } from "@/lib/communicate/client";
import { SMALL_CONVERSATION, type ConversationDetail, type MessageView } from "@/lib/communicate/model";
import { calm, MOTION } from "@/lib/communicate/motion";
import type { ConversationStore } from "@/lib/communicate/store";
import { displayZone, showTime } from "@/lib/display-clock";
import { cn } from "@/lib/utils";

const GROUP_MS = 5 * 60_000;
type Panel = "about" | "people" | "files" | "pinned" | "ai" | null;

/** Mount it with the conversation's id as key. */
export function ConversationView({ id, threadId, messageId }: { id: string; threadId: string | null; messageId: string | null }) {
  const client = useChatClient();
  const store = client.conversation(id);
  const detail = useConversation(store, (state) => state.detail);
  const error = useConversation(store, (state) => state.error);
  const [panel, setPanel] = React.useState<Panel>(null);
  const [meeting, setMeeting] = React.useState<{ now: boolean } | null>(null);
  const beside = useMediaQuery("(min-width: 1280px)");
  const [finding, setFinding] = React.useState(false);
  const pane = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.code !== "KeyF") return;
      event.preventDefault();
      setFinding(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  React.useEffect(() => client.show(id), [client, id]);
  React.useEffect(() => {
    // A link to a reply is shown in its thread.
    if (messageId && !threadId) void store.jumpTo(messageId);
  }, [messageId, store, threadId]);

  if (error && !detail) {
    const gone = error.code === "not-found" || error.code === "forbidden";
    return (
      <div className="flex min-w-0 flex-1 flex-col">
        <div className={cn(paneHeader, "md:hidden")}><BackButton /></div>
        <EmptyState size="lg" title={gone ? "This conversation isn't available" : "The conversation couldn't be loaded"} description={gone ? "It doesn't exist, or you don't have access to it." : error.message} actions={gone ? <Button variant="outline" size="sm" onClick={() => go("/communicate")}>All conversations</Button> : <Button variant="outline" size="sm" onClick={() => void store.open()}><RefreshCw aria-hidden="true" />Try again</Button>} />
      </div>
    );
  }

  const side = !detail ? null : threadId ? (
    <ThreadPanel key={threadId} store={store} detail={detail} rootId={threadId} messageId={messageId} onClose={() => go(conversationHref(id))} />
  ) : panel === "ai" ? (
    <AiPanel detail={detail} onClose={() => setPanel(null)} />
  ) : panel ? (
    <DetailsPanel store={store} detail={detail} tab={panel} onTab={setPanel} onClose={() => setPanel(null)} />
  ) : null;
  const closeSide = () => (threadId ? go(conversationHref(id)) : setPanel(null));
  const toggle = (next: Panel) => {
    if (threadId) go(conversationHref(id));
    setPanel(panel === next && !threadId ? null : next);
  };

  return (
    <div className="flex min-w-0 flex-1">
      <section ref={pane} aria-label={detail ? nameOfConversation(detail) : "Conversation"} className="flex min-w-0 flex-1 flex-col">
        <Header detail={detail} panel={threadId ? null : panel} onPanel={toggle} onMeeting={(now) => setMeeting({ now })} onFind={() => setFinding(true)} />
        {finding ? <FindBar store={store} content={pane} onClose={() => setFinding(false)} /> : null}
        <Messages store={store} detail={detail} />
      </section>
      {side ? (
        beside ? <aside aria-label={threadId ? "Thread" : "Details"} className="flex w-[380px] shrink-0 flex-col border-l">{side}</aside> : <Drawer open focusPanel onOpenChange={(open) => !open && closeSide()} className="max-w-[440px]">{side}</Drawer>
      ) : null}
      {meeting && detail ? <MeetingDialog detail={detail} startNow={meeting.now} onClose={() => setMeeting(null)} /> : null}
    </div>
  );
}

const BackButton = () => <button type="button" className={cn(iconButton, "-ml-1 md:hidden")} onClick={() => go("/communicate")} aria-label="All conversations"><ArrowLeft aria-hidden="true" /></button>;

function Header({ detail, panel, onPanel, onMeeting, onFind }: { detail: ConversationDetail | null; panel: Panel; onPanel: (panel: Panel) => void; onMeeting: (now: boolean) => void; onFind: () => void }) {
  const calls = useCalls();
  const other = detail?.kind === "direct" ? detail.people[0] : undefined;
  const presence = useChat((chat) => (other ? chat.presence[other.id] : undefined));
  const now = useNow();
  useWatch(detail && detail.memberCount <= SMALL_CONVERSATION ? detail.members.map((member) => member.id) : []);
  if (!detail) return <div className={paneHeader}><BackButton /><Skeleton className="size-7 rounded-lg" /><Skeleton className="h-4 w-40" /></div>;

  const local = presence?.timeZone && now ? showTime(now, { hour: "numeric", minute: "2-digit", timeZone: presence.timeZone }) : null;
  const elsewhere = presence?.timeZone && presence.timeZone !== displayZone();
  const line = other
    ? [presence?.statusText ? `${presence.statusEmoji} ${presence.statusText}`.trim() : presence ? PRESENCE_LABEL[presence.state] : null, other.guest ? (other.company ? `Guest from ${other.company}` : "Guest") : null, local && elsewhere ? `${local} there` : null, presence?.working === false ? "outside working hours" : null].filter(Boolean).join(", ")
    : [detail.kind === "direct" ? "Only you can see this" : `${detail.memberCount} ${detail.memberCount === 1 ? "person" : "people"}`, detail.topic || null].filter(Boolean).join(", ");
  // One call per conversation: whoever is in one here is in that one, even if the news is late.
  const live = detail.call && calls.current?.conversationId !== detail.id;
  return (
    <header data-call-avoid="top" className={cn(paneHeader, "h-auto min-h-12 flex-wrap")}>
      <BackButton />
      <h1 className="flex min-w-24 flex-1 items-center gap-2.5">{other ? <PersonTrigger person={`u_${other.id}`} name={other.name} className="shrink-0 rounded-full"><ConversationMark item={detail} size="sm" /></PersonTrigger> : null}<button type="button" onClick={() => onPanel("about")} title="Details" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
        {other ? null : <ConversationMark item={detail} size="sm" />}
        <span className="min-w-0">
          <span className="flex items-center gap-2"><span className="truncate text-body font-semibold leading-5">{detail.title}</span>{detail.external ? <span className="hidden shrink-0 rounded-[5px] bg-warning-100 px-1.5 text-2xs font-medium text-warning-700 sm:inline">External</span> : null}{detail.archived ? <span className="shrink-0 rounded-[5px] bg-surface-strong px-1.5 text-2xs font-medium text-muted-foreground">Archived</span> : null}</span>
          {line ? <span className="block truncate text-caption font-normal text-muted-foreground">{line}</span> : null}
        </span>
      </button></h1>
      {live && detail.can.call ? <Button size="xs" variant="live" loading={calls.busy} title={calls.elsewhere === detail.call!.id ? "You are in this call in another tab" : undefined} onClick={() => void calls.join(detail.call!.id, false)}>{calls.elsewhere === detail.call!.id ? "Move call here" : "Join call"}</Button> : null}
      {detail.can.call && !live && detail.memberCount > 1 ? (
        <>
          <Tooltip content="Call"><button type="button" className={iconButton} disabled={calls.busy || calls.current !== null} onClick={() => void calls.start(detail.id, "audio")} aria-label="Start a call"><Phone aria-hidden="true" /></button></Tooltip>
          <Tooltip content="Video call"><button type="button" className={iconButton} disabled={calls.busy || calls.current !== null} onClick={() => void calls.start(detail.id, "video")} aria-label="Start a video call"><Video aria-hidden="true" /></button></Tooltip>
        </>
      ) : null}
      {detail.asGuest ? null : <Tooltip content="Summary by AI"><button type="button" className={cn(iconButton, "max-sm:hidden")} aria-pressed={panel === "ai"} onClick={() => onPanel("ai")} aria-label="Summary by AI"><Sparkles aria-hidden="true" /></button></Tooltip>}
      <Tooltip content="Details"><button type="button" className={cn(iconButton, "max-sm:hidden")} aria-pressed={panel !== null && panel !== "ai"} onClick={() => onPanel("about")} aria-label="Details"><Info aria-hidden="true" /></button></Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" className={iconButton} aria-label="More"><MoreHorizontal aria-hidden="true" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onFind} shortcut="Ctrl Shift F"><Search aria-hidden="true" />Find in conversation</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => go(`/communicate/search?in=${detail.id}`)}><ListFilter aria-hidden="true" />Search with filters</DropdownMenuItem>
          {detail.asGuest ? null : <DropdownMenuItem className="sm:hidden" onSelect={() => onPanel("ai")}><Sparkles aria-hidden="true" />Summary by AI</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => onPanel("people")}><Users aria-hidden="true" />People</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onPanel("files")}><FileUp aria-hidden="true" />Files</DropdownMenuItem>
          {detail.asGuest || !detail.can.post ? null : <><DropdownMenuItem onSelect={() => onMeeting(false)}><CalendarPlus aria-hidden="true" />Schedule a meeting</DropdownMenuItem><DropdownMenuItem onSelect={() => onMeeting(true)}><Video aria-hidden="true" />Start a meeting now</DropdownMenuItem></>}
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}

function Messages({ store, detail }: { store: ConversationStore; detail: ConversationDetail | null }) {
  const me = useChat((chat) => chat.me);
  const connection = useChat((chat) => chat.connection);
  const account = useAccount();
  const now = useNow();
  const { toast } = useToast();
  const state = useConversation(store, (value) => value);
  const { messages, outgoing, loaded, hasOlder, hasNewer, loading, pageError, readUntil, focus } = state;
  const [atEnd, setAtEnd] = React.useState(true);
  const [bright, setBright] = React.useState<string | null>(null);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const scroller = React.useRef<HTMLDivElement>(null);
  const content = React.useRef<HTMLDivElement>(null);
  const stick = React.useRef(true);
  const anchor = React.useRef<{ first: string; height: number } | null>(null);
  const placed = React.useRef(false);
  const composer = React.useRef<ComposerHandle>(null);
  const reply = React.useCallback((message: MessageView) => composer.current?.reply({ id: message.id, seq: message.seq, senderName: message.senderName, preview: message.body.replace(/<@[^>]+>/g, "@…").slice(0, 120) || message.files[0]?.name || "" }), []);
  const { actions, editingId, translations, dialogs } = useMessageActions(store, detail, { reply });
  const waiting = outgoing.filter((item) => !item.threadRootId);
  const firstId = messages[0]?.id;
  const last = messages.at(-1);

  /* ── Where the list stands ────────────────────────────────────────────── */

  const toEnd = React.useCallback((smooth = false) => {
    const box = scroller.current;
    box?.scrollTo({ top: box.scrollHeight, behavior: smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  }, []);

  React.useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || !loaded || !firstId) return;
    if (!placed.current) {
      placed.current = true;
      const line = box.querySelector("[data-new-line]");
      // Start where the person left off, with a little of what came before.
      if (line) box.scrollTop += line.getBoundingClientRect().top - box.getBoundingClientRect().top - 80;
      else toEnd();
      stick.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    } else if (anchor.current && anchor.current.first !== firstId) box.scrollTop += box.scrollHeight - anchor.current.height;
    else if (stick.current && !hasNewer) toEnd();
    anchor.current = { first: firstId, height: box.scrollHeight };
  }, [firstId, last?.id, waiting.length, loaded, hasNewer, toEnd]);

  React.useEffect(() => {
    const [box, inner] = [scroller.current, content.current];
    if (!box || !inner) return;
    // Pictures, reactions and the keyboard change heights: whoever is at the end stays there.
    const observer = new ResizeObserver(() => {
      if (anchor.current) anchor.current.height = box.scrollHeight;
      if (stick.current) toEnd();
    });
    observer.observe(inner);
    observer.observe(box);
    return () => observer.disconnect();
  }, [toEnd]);

  React.useEffect(() => {
    if (!focus) return;
    stick.current = false;
    const frame = requestAnimationFrame(() => {
      document.getElementById(`message-${focus.id}`)?.scrollIntoView({ block: "center" });
      setBright(focus.id);
      setActiveId(focus.id);
    });
    const timer = window.setTimeout(() => setBright(null), 2_200);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [focus]);

  function onScroll() {
    const box = scroller.current;
    if (!box) return;
    const left = box.scrollHeight - box.scrollTop - box.clientHeight;
    stick.current = left < 80 && !hasNewer;
    if (stick.current !== atEnd) setAtEnd(stick.current);
    if (box.scrollTop < 400) void store.loadOlder();
    if (left < 400) void store.loadNewer();
    if (stick.current) store.trim();
  }

  /* ── Arrival ──────────────────────────────────────────────────────────── */

  // Only what comes in while somebody watches moves; history and jumps don't.
  const lastShown = React.useRef<string | null>(null);
  const lastId = last?.id ?? null;
  const lastSender = last?.senderId ?? null;
  React.useLayoutEffect(() => {
    const before = lastShown.current;
    lastShown.current = lastId;
    if (!before || !lastId || before === lastId || lastSender === me || !stick.current || calm()) return;
    document.getElementById(`message-${lastId}`)?.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: MOTION.base, easing: MOTION.easing });
  }, [lastId, lastSender, me]);

  /* ── Read ─────────────────────────────────────────────────────────────── */

  const lastSeq = last?.seq ?? 0;
  React.useEffect(() => {
    const look = () => {
      if (lastSeq && document.visibilityState === "visible" && document.hasFocus() && stick.current && !hasNewer) store.read(lastSeq);
    };
    look();
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [atEnd, detail?.joined, hasNewer, lastSeq, store]);

  /* ── Keyboard ─────────────────────────────────────────────────────────── */

  const tabStop = messages.some((message) => message.id === activeId) ? activeId : (last?.id ?? null);
  function onKeyDown(event: React.KeyboardEvent) {
    const article = event.target as HTMLElement;
    if (!article.dataset.message || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    const all = [...(content.current?.querySelectorAll<HTMLElement>("[data-message]") ?? [])];
    const next = all[all.indexOf(article) + (event.key === "ArrowUp" ? -1 : 1)];
    if (!next) return event.key === "ArrowDown" ? composer.current?.focus() : undefined;
    setActiveId(next.dataset.message!);
    next.focus();
  }

  const editLast = () => {
    const own = [...messages].reverse().find((message) => message.senderId === me && message.kind === "text" && !message.deletedAt);
    if (own) actions.startEdit(own);
  };

  const newLine = readUntil === null ? null : messages.find((message) => message.seq > readUntil && message.senderId !== me && message.kind !== "system")?.id;
  const canWrite = detail?.can.post ?? false;

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={(event) => canWrite && event.dataTransfer.types.includes("Files") && setDragging(true)}
      onDragOver={(event) => canWrite && event.preventDefault()}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setDragging(false)}
      onDrop={(event) => {
        setDragging(false);
        if (!canWrite) return;
        event.preventDefault();
        composer.current?.addFiles([...event.dataTransfer.files]);
      }}
    >
      {connection === "offline" ? <p role="status" className="shrink-0 bg-warning-50 px-4 py-1.5 text-center text-[13px] text-warning-700">You&apos;re offline. What you write is sent when the connection is back.</p> : null}
      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]">
        <div ref={content} role="log" aria-label="Messages" aria-busy={loading !== null} onKeyDown={onKeyDown} className="flex min-h-full flex-col justify-end pb-2 pt-4">
          {!loaded ? (
            pageError ? <LoadFailed text={pageError} onRetry={() => void store.open()} /> : <MessageSkeleton />
          ) : (
            <>
              {hasOlder ? (pageError ? <LoadFailed text={pageError} onRetry={() => void store.loadOlder()} /> : <div className="flex h-10 items-center justify-center text-caption text-subtle-foreground">{loading === "older" ? "Loading earlier messages…" : null}</div>) : detail ? <Beginning detail={detail} /> : null}
              {messages.map((message, index) => {
                const before = messages[index - 1];
                const newDay = !before || !sameDay(before.createdAt, message.createdAt);
                const isNew = message.id === newLine;
                const first = newDay || isNew || before!.senderId !== message.senderId || before!.kind === "system" || before!.deletedAt !== null || message.replyTo !== null || new Date(message.createdAt).getTime() - new Date(before!.createdAt).getTime() > GROUP_MS;
                return (
                  <React.Fragment key={message.id}>
                    {newDay ? <div className="mt-4 flex items-center gap-3 px-4 text-caption font-medium text-muted-foreground"><span className="h-px flex-1 bg-border" /><span>{now ? dayName(message.createdAt, now) : ""}</span><span className="h-px flex-1 bg-border" /></div> : null}
                    {isNew ? <div data-new-line className="mt-3 flex items-center gap-3 px-4 text-caption font-semibold text-brand-700"><span className="h-px flex-1 bg-brand-500" /><span>New</span></div> : null}
                    {detail ? <MessageItem message={message} first={first} detail={detail} me={me} editing={editingId === message.id} highlighted={bright === message.id} translation={translations[message.id]} tabIndex={message.id === tabStop ? 0 : -1} actions={actions} /> : null}
                  </React.Fragment>
                );
              })}
              {waiting.map((item, index) => (
                <OutgoingItem key={item.clientId} item={item} name={account?.name ?? "You"} people={detail?.members ?? []} me={me} first={index === 0 && last?.senderId !== me} onRetry={() => store.retry(item.clientId)} onDiscard={() => store.discard(item.clientId)} />
              ))}
              {detail && last && !hasNewer && waiting.length === 0 ? <Receipt detail={detail} last={last} me={me} /> : null}
              {hasNewer ? <div className="flex h-10 items-center justify-center text-caption text-subtle-foreground">{loading === "newer" ? "Loading…" : null}</div> : null}
            </>
          )}
        </div>
      </div>
      <div className="relative h-0">
        {loaded && (!atEnd || hasNewer) ? (
          <Button size="sm" variant="outline" className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-elevated shadow-md" onClick={() => { stick.current = true; if (hasNewer) { placed.current = false; void store.latest(); } else toEnd(true); }}>
            <ArrowDown aria-hidden="true" />{detail && last && detail.lastReadSeq < last.seq ? "New messages" : "Latest"}
          </Button>
        ) : null}
      </div>
      <TypingLine typingKey={store.id} detail={detail} />
      {!detail ? <div className="px-4 pb-3"><Skeleton className="h-[84px] w-full rounded-xl" /></div> : canWrite ? (
        <Composer ref={composer} store={store} detail={detail} onEditLast={editLast} placeholder={`Message ${nameOfConversation(detail)}`} autoFocus />
      ) : (
        <CannotWrite detail={detail} onJoin={async () => {
          const result = await api(`conversations/${detail.id}/me`, { body: { do: "join" } });
          if (!result.ok) toast({ title: "Couldn't join", description: result.message, variant: "danger" });
          else await store.loadDetail();
        }} />
      )}
      {dragging ? <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-brand-500 bg-background/90 text-body font-medium">Drop files to send them here</div> : null}
      {dialogs}
    </div>
  );
}

export function TypingLine({ typingKey, detail }: { typingKey: string; detail: ConversationDetail | null }) {
  const typing = useChat((chat) => chat.typing[typingKey]);
  const names = (typing ?? []).flatMap((id) => detail?.members.find((member) => member.id === id)?.name.split(" ")[0] ?? []);
  return <p aria-live="polite" className="flex h-5 shrink-0 items-center gap-2 px-4 text-caption text-muted-foreground md:px-5">{names.length ? <span aria-hidden="true" className="flex shrink-0 gap-[3px]">{[0, 160, 320].map((delay) => <span key={delay} style={{ animationDelay: `${delay}ms` }} className="size-[5px] rounded-full bg-muted-foreground animate-typing" />)}</span> : null}<span className="truncate">{names.length === 0 ? "" : names.length === 1 ? `${names[0]} is typing…` : names.length === 2 ? `${names[0]} and ${names[1]} are typing…` : "Several people are typing…"}</span></p>;
}

function Receipt({ detail, last, me }: { detail: ConversationDetail; last: MessageView; me: string | null }) {
  if (last.senderId !== me || last.deletedAt || last.kind === "system" || detail.memberCount > SMALL_CONVERSATION || detail.memberCount < 2) return null;
  const others = detail.members.filter((member) => member.id !== me);
  const read = others.filter((member) => member.lastReadSeq >= last.seq);
  const text = detail.kind === "direct" ? (read.length ? "Read" : others.some((member) => member.deliveredSeq >= last.seq) ? "Delivered" : "Sent") : read.length === 0 ? "Sent" : read.length === others.length ? "Read by everyone" : `Read by ${read.length}`;
  if (detail.kind === "direct" || read.length === 0) return <p className="self-end px-4 pt-0.5 text-caption text-subtle-foreground">{text}</p>;
  return (
    <p title={read.map((member) => member.name).join(", ")} className="flex items-center gap-1.5 self-end px-4 pt-1 text-caption text-subtle-foreground">
      {text}
      <span aria-hidden="true" className="flex -space-x-1">{read.slice(0, 5).map((member) => <PersonAvatar key={member.id} id={member.id} name={member.name} size="xs" presence={false} className="rounded-full ring-2 ring-background [&>*]:size-4 [&>*]:text-[8px]" />)}</span>
    </p>
  );
}

function Beginning({ detail }: { detail: ConversationDetail }) {
  const text =
    detail.kind === "direct" ? (detail.people[0] ? `This is the start of your conversation with ${detail.people[0].name}.` : "Write notes here, or keep links and files. Only you can see them.")
    : detail.kind === "group" ? "This is the start of the group."
    : detail.description || `This is the start of #${detail.title}.`;
  return (
    <div className="px-4 pb-2 pt-6">
      <ConversationMark item={detail} size="lg" />
      <h2 className="mt-3 text-title-3 font-semibold">{nameOfConversation(detail)}</h2>
      <p className="mt-1 max-w-prose text-body text-muted-foreground">{text}</p>
    </div>
  );
}

function CannotWrite({ detail, onJoin }: { detail: ConversationDetail; onJoin: () => Promise<void> }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="mx-3 mb-3 flex min-h-12 items-center justify-center gap-3 rounded-xl bg-surface px-4 py-2 text-[13px] text-muted-foreground md:mx-4">
      {detail.archived ? "This conversation is archived. You can read it, but not write." : detail.can.join ? <><span>You&apos;re looking at #{detail.title}.</span><Button size="sm" loading={busy} onClick={() => { setBusy(true); void onJoin().finally(() => setBusy(false)); }}>Join channel</Button></> : "Only admins can write in this channel."}
    </div>
  );
}

const LoadFailed = ({ text, onRetry }: { text: string; onRetry: () => void }) => <div role="alert" className="flex items-center justify-center gap-3 py-4 text-[13px] text-muted-foreground">{text}<Button size="xs" variant="outline" onClick={onRetry}>Try again</Button></div>;

export function MessageSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="space-y-5 px-4 py-2">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex gap-3"><Skeleton className="size-8 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-32" /><Skeleton className="h-3.5" style={{ width: `${[70, 45, 85, 60][index % 4]}%` }} /></div></div>
      ))}
    </div>
  );
}
