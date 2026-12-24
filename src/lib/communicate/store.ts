/**
 * What this window knows about the conversations, outside React.
 *
 * The server tells windows *that* something changed, never what. A
 * conversation then asks for everything since the last revision it has seen;
 * the same question closes the gap after a lost connection. So a lost, late
 * or doubled event changes when something appears, not whether it does.
 */

import { api, type ApiResult } from "@/lib/communicate/client";
import type { CallView, ChangesPage, ChatEvent, ChatFileView, ConversationDetail, ConversationSummary, MessagePage, MessageView, PresenceView, QuoteView } from "@/lib/communicate/model";

export class Store<S extends object> {
  #state: S;
  #listeners = new Set<() => void>();
  constructor(initial: S) {
    this.#state = initial;
  }
  readonly get = (): S => this.#state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
  protected set(patch: Partial<S>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of [...this.#listeners]) listener();
  }
}

/** Runs one at a time; calls that arrive meanwhile lead to exactly one more run. */
/** Worth asking again: the answer got lost, or the server had a bad moment. */
const passing = (code: string) => code === "network" || code === "server-error";

export function singleFlight(work: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  const run = async (): Promise<void> => {
    try {
      do {
        again = false;
        await work();
      } while (again);
    } finally {
      // Also after an error, or nothing would ever run again.
      running = null;
    }
  };
  return () => {
    if (running) again = true;
    else running = run();
    return running;
  };
}

export interface Outgoing {
  clientId: string;
  body: string;
  files: ChatFileView[];
  replyTo: QuoteView | null;
  threadRootId: string | null;
  alsoInMain: boolean;
  at: string;
  /** waiting: no connection, goes out by itself once there is one. */
  state: "sending" | "waiting" | "failed";
  problem?: string;
}

export interface ThreadState {
  root: MessageView | null;
  replies: MessageView[];
  hasOlder: boolean;
  following: boolean;
  /** Replies after this one are new. */
  readUntil: number;
  loading: boolean;
  error: string | null;
}

export interface ConversationState {
  detail: ConversationDetail | null;
  /** Why there is nothing to show. */
  error: { code: string; message: string } | null;
  messages: MessageView[];
  loaded: boolean;
  hasOlder: boolean;
  hasNewer: boolean;
  loading: "first" | "older" | "newer" | null;
  /** Loading more failed; what is there stays. */
  pageError: string | null;
  outgoing: Outgoing[];
  /** Where the "New" line goes: read up to here when it was opened. */
  readUntil: number | null;
  /** A message to scroll to; `at` makes a second visit count. */
  focus: { id: string; at: number } | null;
  threads: Record<string, ThreadState>;
}

const KEEP = 400;
const bySeq = (a: MessageView, b: MessageView) => a.seq - b.seq;
const inMain = (message: MessageView) => message.threadRootId === null || message.alsoInMain;
const emptyThread: ThreadState = { root: null, replies: [], hasOlder: false, following: false, readUntil: 0, loading: true, error: null };

export class ConversationStore extends Store<ConversationState> {
  #revision = 0;
  #queue: Promise<void> = Promise.resolve();
  #readSent = 0;
  #readTimer: ReturnType<typeof setTimeout> | null = null;
  #page = 0;
  readonly id: string;
  readonly #onRead: (id: string, seq: number) => void;
  readonly #keep: (id: string, outgoing: Outgoing[]) => void;
  readonly #onWritten: (typingKey: string, userId: string) => void;

  /** News was announced but couldn't be fetched. */
  readonly #onLost: () => void;

  constructor(id: string, options: { onLost?: () => void; onRead?: (id: string, seq: number) => void; keep?: (id: string, outgoing: Outgoing[]) => void; onWritten?: (typingKey: string, userId: string) => void; outgoing?: Outgoing[] } = {}) {
    super({ detail: null, error: null, messages: [], loaded: false, hasOlder: false, hasNewer: false, loading: null, pageError: null, outgoing: options.outgoing ?? [], readUntil: null, focus: null, threads: {} });
    this.id = id;
    this.#onLost = options.onLost ?? (() => undefined);
    this.#onRead = options.onRead ?? (() => undefined);
    this.#keep = options.keep ?? (() => undefined);
    this.#onWritten = options.onWritten ?? (() => undefined);
  }

  #path = (rest = "") => `conversations/${this.id}${rest}`;

  /* ── Loading ──────────────────────────────────────────────────────────── */

  /** Opens at the end, or around a message. Shows what is already here at once. */
  async open(): Promise<void> {
    const { loaded, detail, messages } = this.get();
    if (loaded && detail) {
      this.set({ readUntil: detail.lastReadSeq < (messages.at(-1)?.seq ?? 0) ? detail.lastReadSeq : null });
      await Promise.all([this.catchUp(), this.loadDetail()]);
      return;
    }
    await Promise.all([this.loadDetail(true), this.latest()]);
    void this.flush();
  }

  async loadDetail(first = false): Promise<void> {
    const result = await api<ConversationDetail>(this.#path());
    if (!result.ok) {
      // A lost connection doesn't take away what is on the screen.
      if (result.code === "not-found" || !this.get().detail) this.set({ error: result });
      if (passing(result.code)) this.#onLost();
      return;
    }
    this.set({ detail: result.data, error: null, ...(first && result.data.unread > 0 ? { readUntil: result.data.lastReadSeq } : {}) });
  }

  async latest(): Promise<void> {
    await this.#load("first", "", (page) => ({ messages: page.messages, hasOlder: page.hasOlder, hasNewer: false }));
  }

  async #load(kind: "first" | "older" | "newer", query: string, merge: (page: MessagePage) => Partial<ConversationState>): Promise<boolean> {
    const mine = ++this.#page;
    this.set({ loading: kind, pageError: null });
    const result = await api<MessagePage>(this.#path(`/messages${query}`));
    // A later request replaced this one.
    if (mine !== this.#page) return false;
    if (!result.ok) {
      this.set({ loading: null, pageError: result.message });
      if (kind === "first" && passing(result.code)) this.#onLost();
      return false;
    }
    if (kind === "first") this.#revision = result.data.revision;
    this.set({ ...merge(result.data), loaded: true, loading: null });
    this.#dropDelivered();
    // Something may have changed between the two answers.
    if (kind !== "first" && result.data.revision > this.#revision) void this.catchUp();
    return true;
  }

  async loadOlder(): Promise<void> {
    const { messages, hasOlder, loading } = this.get();
    if (!hasOlder || loading || !messages[0]) return;
    await this.#load("older", `?before=${messages[0].seq}`, (page) => ({ messages: this.#union(page.messages), hasOlder: page.hasOlder }));
  }

  async loadNewer(): Promise<void> {
    const { messages, hasNewer, loading } = this.get();
    if (!hasNewer || loading || messages.length === 0) return;
    await this.#load("newer", `?after=${messages.at(-1)!.seq}`, (page) => ({ messages: this.#union(page.messages), hasNewer: page.hasNewer }));
  }

  /** Shows a message, loading its surroundings if they aren't here. */
  async jumpTo(messageId: string, seq?: number): Promise<boolean> {
    if (!this.get().messages.some((message) => message.id === messageId)) {
      let at = seq;
      if (at === undefined) {
        const found = await api<MessageView>(this.#path(`/messages/${messageId}`));
        if (!found.ok) return false;
        at = found.data.seq;
      }
      const loaded = await this.#load("first", `?around=${at}`, (page) => ({ messages: page.messages, hasOlder: page.hasOlder, hasNewer: page.hasNewer }));
      if (!loaded || !this.get().messages.some((message) => message.id === messageId)) return false;
    }
    this.set({ focus: { id: messageId, at: Date.now() } });
    return true;
  }

  #union(added: MessageView[]): MessageView[] {
    const byId = new Map(this.get().messages.map((message) => [message.id, message]));
    for (const message of added) {
      const known = byId.get(message.id);
      if (!known || known.revision <= message.revision) byId.set(message.id, message);
    }
    return [...byId.values()].sort(bySeq);
  }

  /** At the end, long scrolling back is forgotten again. */
  trim(): void {
    const { messages, hasNewer, loading } = this.get();
    if (messages.length > KEEP && !hasNewer && !loading) this.set({ messages: messages.slice(-KEEP / 2), hasOlder: true });
  }

  /* ── Staying current ──────────────────────────────────────────────────── */

  readonly catchUp = singleFlight(async () => {
    if (!this.get().loaded) return;
    const result = await api<ChangesPage>(this.#path(`/messages?since=${this.#revision}`));
    if (!result.ok) {
      if (result.code === "not-found") this.gone();
      else if (passing(result.code)) this.#onLost();
      return;
    }
    if (result.data.reset) return void (await Promise.all([this.latest(), this.loadDetail()]));
    // Who is in it, and whether they are guests, must be right before the next word is written.
    const seats = new Set(this.get().detail?.members.map((member) => member.id));
    for (const message of result.data.messages) {
      const isNew = message.senderId !== null && message.editedAt === null && message.deletedAt === null && Date.now() - new Date(message.createdAt).getTime() < 60_000;
      if (isNew) this.#onWritten(message.threadRootId ? `${this.id}:${message.threadRootId}` : this.id, message.senderId!);
    }
    if (result.data.messages.some((message) => message.kind === "system" || (message.senderId !== null && !seats.has(message.senderId)))) void this.loadDetail();
    this.#revision = Math.max(this.#revision, result.data.revision);
    this.#apply(result.data.messages);
  });

  /** What was missed, or everything if it couldn't be loaded in the first place. */
  async recover(): Promise<void> {
    const { loaded, detail, error, pageError, loading } = this.get();
    if (loaded && detail) return this.catchUp();
    if (loading || (error && !passing(error.code))) return;
    if (error || pageError) await this.open();
  }

  heard(revision: number): void {
    if (this.get().loaded && revision > this.#revision) void this.catchUp();
  }

  gone(): void {
    this.set({ error: { code: "not-found", message: "You no longer have access to this conversation." }, detail: null, messages: [], threads: {}, outgoing: [] });
    this.#keep(this.id, []);
  }

  #apply(changed: MessageView[]): void {
    if (changed.length === 0) return;
    const { messages, hasNewer, hasOlder, threads } = this.get();
    const from = messages[0]?.seq ?? 0;
    const to = messages.at(-1)?.seq ?? 0;
    const shown = new Set(messages.map((message) => message.id));
    // Only what belongs to the loaded stretch: a gap would look like the whole story.
    const main = changed.filter((message) => inMain(message) && (shown.has(message.id) || (message.seq > to ? !hasNewer : message.seq >= from || !hasOlder)));
    const nextThreads = { ...threads };
    for (const [rootId, thread] of Object.entries(threads)) {
      const root = changed.find((message) => message.id === rootId);
      const replies = changed.filter((message) => message.threadRootId === rootId);
      if (!root && replies.length === 0) continue;
      const byId = new Map(thread.replies.map((message) => [message.id, message]));
      for (const reply of replies) if (byId.has(reply.id) || !thread.hasOlder || reply.seq > (thread.replies[0]?.seq ?? 0)) byId.set(reply.id, newer(byId.get(reply.id), reply));
      nextThreads[rootId] = { ...thread, root: root ? newer(thread.root ?? undefined, root) : thread.root, replies: [...byId.values()].sort(bySeq) };
    }
    this.set({ messages: this.#union(main), threads: nextThreads });
    this.#dropDelivered();
  }

  /** A message that has arrived is no longer on its way. */
  #dropDelivered(): void {
    const { outgoing, messages, threads } = this.get();
    if (outgoing.length === 0) return;
    const here = new Set([...messages, ...Object.values(threads).flatMap((thread) => thread.replies)].map((message) => message.clientId));
    if (outgoing.some((item) => here.has(item.clientId))) this.#setOutgoing(outgoing.filter((item) => !here.has(item.clientId)));
  }

  /* ── Sending ──────────────────────────────────────────────────────────── */

  #setOutgoing(outgoing: Outgoing[]): void {
    this.set({ outgoing });
    this.#keep(this.id, outgoing);
  }

  #mark(clientId: string, patch: Partial<Outgoing>): void {
    this.#setOutgoing(this.get().outgoing.map((item) => (item.clientId === clientId ? { ...item, ...patch } : item)));
  }

  send(input: { body: string; files?: ChatFileView[]; replyTo?: QuoteView | null; threadRootId?: string | null; alsoInMain?: boolean }): string {
    const item: Outgoing = {
      clientId: crypto.randomUUID(),
      body: input.body,
      files: input.files ?? [],
      replyTo: input.replyTo ?? null,
      threadRootId: input.threadRootId ?? null,
      alsoInMain: input.alsoInMain ?? false,
      at: new Date().toISOString(),
      state: "sending",
    };
    this.#setOutgoing([...this.get().outgoing, item]);
    if (this.get().hasNewer && !item.threadRootId) void this.latest();
    this.#enqueue(item.clientId);
    return item.clientId;
  }

  /** One after the other: messages arrive in the order they were written. */
  #enqueue(clientId: string): void {
    this.#queue = this.#queue.then(() => this.#deliver(clientId));
  }

  async #deliver(clientId: string): Promise<void> {
    const item = this.get().outgoing.find((entry) => entry.clientId === clientId);
    if (!item || item.state !== "sending") return;
    // Something written earlier still waits for a connection: this waits behind it.
    const ahead = this.get().outgoing.slice(0, this.get().outgoing.indexOf(item)).some((entry) => entry.state === "waiting");
    if (ahead) return this.#mark(clientId, { state: "waiting" });
    // Sending twice is harmless: the server keeps one message per clientId.
    const result = await api<MessageView>(this.#path("/messages"), {
      body: { clientId, body: item.body, fileIds: item.files.map((file) => file.id), replyToId: item.replyTo?.id ?? null, threadRootId: item.threadRootId, alsoInMain: item.alsoInMain },
    });
    if (!result.ok) return this.#mark(clientId, result.code === "network" ? { state: "waiting" } : { state: "failed", problem: result.message });
    const { detail } = this.get();
    if (detail && inMain(result.data)) this.set({ detail: { ...detail, lastReadSeq: Math.max(detail.lastReadSeq, result.data.seq) }, readUntil: null });
    this.#apply([result.data]);
    this.#setOutgoing(this.get().outgoing.filter((entry) => entry.clientId !== clientId));
  }

  /** The connection is back. */
  async flush(): Promise<void> {
    const waiting = this.get().outgoing.filter((item) => item.state !== "failed");
    if (waiting.length === 0) return;
    this.#setOutgoing(this.get().outgoing.map((item) => (item.state === "waiting" ? { ...item, state: "sending" } : item)));
    for (const item of waiting) this.#enqueue(item.clientId);
    await this.#queue;
  }

  retry(clientId: string): void {
    this.#mark(clientId, { state: "sending", problem: undefined });
    this.#enqueue(clientId);
  }

  discard(clientId: string): Outgoing | undefined {
    const item = this.get().outgoing.find((entry) => entry.clientId === clientId);
    this.#setOutgoing(this.get().outgoing.filter((entry) => entry.clientId !== clientId));
    return item;
  }

  /* ── Acting on messages ───────────────────────────────────────────────── */

  find(messageId: string): MessageView | undefined {
    const { messages, threads } = this.get();
    return messages.find((message) => message.id === messageId) ?? Object.values(threads).flatMap((thread) => [...(thread.root ? [thread.root] : []), ...thread.replies]).find((message) => message.id === messageId);
  }

  #replace(message: MessageView): void {
    const swap = (list: MessageView[]) => list.map((entry) => (entry.id === message.id ? message : entry));
    const { messages, threads } = this.get();
    this.set({ messages: swap(messages), threads: Object.fromEntries(Object.entries(threads).map(([id, thread]) => [id, { ...thread, root: thread.root?.id === message.id ? message : thread.root, replies: swap(thread.replies) }])) });
  }

  /** Shows the change at once, and takes it back if the server refuses. */
  async #act(messageId: string, body: object, guess: (message: MessageView) => MessageView, method = "PATCH"): Promise<ApiResult<MessageView | { saved: boolean }>> {
    const before = this.find(messageId);
    if (before) this.#replace(guess(before));
    const result = await api<MessageView | { saved: boolean }>(this.#path(`/messages/${messageId}`), method === "DELETE" ? { method } : { method, body });
    if (!result.ok) {
      if (before) this.#replace(before);
    } else if ("id" in result.data) {
      const known = this.find(messageId);
      if (!known || known.revision <= result.data.revision) this.#replace(result.data);
    }
    return result;
  }

  react(messageId: string, emoji: string, on: boolean) {
    return this.#act(messageId, { do: "react", emoji, on }, (message) => {
      const known = message.reactions.find((reaction) => reaction.emoji === emoji);
      const count = (known?.count ?? 0) + (on ? 1 : -1);
      const next = { emoji, count, mine: on, names: known?.names ?? [] };
      return { ...message, reactions: known ? message.reactions.map((reaction) => (reaction.emoji === emoji ? next : reaction)).filter((reaction) => reaction.count > 0) : [...message.reactions, next] };
    });
  }
  edit(messageId: string, body: string) {
    return this.#act(messageId, { do: "edit", body }, (message) => ({ ...message, body, editedAt: new Date().toISOString() }));
  }
  remove(messageId: string) {
    return this.#act(messageId, {}, (message) => ({ ...message, body: "", files: [], reactions: [], deletedAt: new Date().toISOString() }), "DELETE");
  }
  pin(messageId: string, on: boolean) {
    return this.#act(messageId, { do: "pin", on }, (message) => ({ ...message, pinnedAt: on ? new Date().toISOString() : null }));
  }
  resolve(messageId: string, on: boolean) {
    return this.#act(messageId, { do: "resolve", on }, (message) => ({ ...message, resolvedAt: on ? new Date().toISOString() : null }));
  }
  save(messageId: string, on: boolean) {
    return this.#act(messageId, { do: "save", on }, (message) => ({ ...message, saved: on }));
  }

  /* ── Threads ──────────────────────────────────────────────────────────── */

  #thread(rootId: string, patch: Partial<ThreadState>): void {
    const { threads } = this.get();
    this.set({ threads: { ...threads, [rootId]: { ...(threads[rootId] ?? emptyThread), ...patch } } });
  }

  async openThread(rootId: string): Promise<void> {
    this.#thread(rootId, { loading: true, error: null, ...(this.get().threads[rootId] ? {} : { root: this.find(rootId) ?? null }) });
    const result = await api<{ root: MessageView; replies: MessageView[]; hasOlder: boolean; following: boolean; lastReadSeq: number; revision: number }>(this.#path(`/messages/${rootId}?view=thread`));
    if (!result.ok) return this.#thread(rootId, { loading: false, error: result.message });
    const { root, replies, hasOlder, following, lastReadSeq } = result.data;
    this.#thread(rootId, { root, replies, hasOlder, following, readUntil: lastReadSeq, loading: false });
    this.#dropDelivered();
  }

  closeThread(rootId: string): void {
    const threads = { ...this.get().threads };
    delete threads[rootId];
    this.set({ threads });
  }

  async olderReplies(rootId: string): Promise<void> {
    const thread = this.get().threads[rootId];
    if (!thread?.hasOlder || thread.loading || !thread.replies[0]) return;
    this.#thread(rootId, { loading: true, error: null });
    const result = await api<{ replies: MessageView[]; hasOlder: boolean }>(this.#path(`/messages/${rootId}?view=thread&before=${thread.replies[0].seq}`));
    const now = this.get().threads[rootId];
    if (!now) return;
    if (!result.ok) return this.#thread(rootId, { loading: false, error: result.message });
    const known = new Set(now.replies.map((reply) => reply.id));
    this.#thread(rootId, { loading: false, hasOlder: result.data.hasOlder, replies: [...result.data.replies.filter((reply) => !known.has(reply.id)), ...now.replies] });
  }

  async follow(rootId: string, on: boolean): Promise<ApiResult<unknown>> {
    this.#thread(rootId, { following: on });
    const result = await api(this.#path(`/messages/${rootId}`), { method: "PATCH", body: { do: "follow", on } });
    if (!result.ok) this.#thread(rootId, { following: !on });
    return result;
  }

  readThread(rootId: string, seq: number): void {
    void api(this.#path(`/messages/${rootId}`), { method: "PATCH", body: { do: "read-thread", seq } });
  }

  /* ── Reading ──────────────────────────────────────────────────────────── */

  /** Everything up to here has been on the screen. */
  read(seq: number): void {
    const { detail } = this.get();
    if (!detail?.joined || seq <= this.#readSent || (seq <= detail.lastReadSeq && !detail.markedUnread)) return;
    this.#readSent = seq;
    this.set({ detail: { ...detail, lastReadSeq: Math.max(seq, detail.lastReadSeq), markedUnread: false } });
    this.#onRead(this.id, seq);
    if (this.#readTimer) clearTimeout(this.#readTimer);
    this.#readTimer = setTimeout(async () => {
      const result = await api(this.#path("/me"), { body: { do: "read", seq: this.#readSent } });
      if (!result.ok) this.#readSent = 0;
    }, 250);
  }

  /** "Mark as unread" makes the next look count again. */
  forgetRead(): void {
    this.#readSent = 0;
  }

  personRead(userId: string, seq: number, kind: "read" | "delivered"): void {
    const { detail } = this.get();
    if (!detail) return;
    const field = kind === "read" ? "lastReadSeq" : "deliveredSeq";
    this.set({ detail: { ...detail, members: detail.members.map((member) => (member.id === userId ? { ...member, [field]: Math.max(member[field], seq), ...(kind === "read" ? { deliveredSeq: Math.max(member.deliveredSeq, seq) } : {}) } : member)) } });
  }
}

const newer = (known: MessageView | undefined, next: MessageView) => (known && known.revision > next.revision ? known : next);

/* ── Everything else in the window ──────────────────────────────────────── */

export type Connection = "connecting" | "live" | "polling" | "offline";

export interface Badge {
  unread: number;
  mentions: number;
  threads: number;
}

export interface ChatState {
  connection: Connection;
  me: string | null;
  badge: Badge;
  list: ConversationSummary[] | null;
  listError: string | null;
  presence: Record<string, PresenceView>;
  /** Who is writing, by conversation or `conversation:thread`. */
  typing: Record<string, string[]>;
  ringing: CallView[];
  /** Whether news may make a sound. */
  sound: boolean;
}

/** Where the socket comes from; tests put their own here. */
export type Connect = (access: { url: string; key: string; topic: string }, on: { event: (event: ChatEvent) => void; up: (connected: boolean) => void }) => Promise<() => void>;

interface LiveAnswer {
  me: string;
  live: { url: string; key: string; topic: string; validUntil: string } | null;
  ringing: CallView[];
  badge: Badge;
  sound: boolean;
}

const TYPING_MS = 6_000;
const HEARTBEAT_MS = 60_000;
/** Without a socket this is the delay; with one it is the safety net. */
const POLL_MS = 8_000;
const CHECK_MS = 90_000;

export class ChatClient extends Store<ChatState> {
  readonly #connect: Connect;
  readonly #conversations = new Map<string, ConversationStore>();
  readonly #open = new Map<string, number>();
  readonly #listeners = new Set<(event: ChatEvent) => void>();
  readonly #typingUntil = new Map<string, Map<string, ReturnType<typeof setTimeout>>>();
  readonly #watched = new Map<string, number>();
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  readonly #late = new Map<string, ReturnType<typeof setTimeout>>();
  #disconnect: (() => void) | null = null;
  #stopped = true;
  #listWanted = false;
  #lastInput = 0;
  #lastBeat = 0;
  #generation = 0;

  constructor(connect: Connect) {
    super({ connection: "connecting", me: null, badge: { unread: 0, mentions: 0, threads: 0 }, list: null, listError: null, presence: {}, typing: {}, ringing: [], sound: false });
    this.#connect = connect;
  }

  /* ── Connection ───────────────────────────────────────────────────────── */

  start(): () => void {
    this.#stopped = false;
    // Opening the page is a sign of life, too.
    this.#lastInput = Date.now();
    const online = () => void this.sync();
    const offline = () => this.set({ connection: "offline" });
    const visible = () => document.visibilityState === "visible" && void this.sync();
    const used = () => {
      const idle = Date.now() - this.#lastInput > HEARTBEAT_MS * 4;
      this.#lastInput = Date.now();
      if (idle) void this.#beat(true);
    };
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", visible);
    for (const name of ["pointerdown", "keydown"]) window.addEventListener(name, used, { passive: true });
    void this.#subscribe();
    const beat = setInterval(() => void this.#beat(), HEARTBEAT_MS);
    let sinceCheck = 0;
    const poll = setInterval(() => {
      sinceCheck += POLL_MS;
      const live = this.get().connection === "live";
      if (document.visibilityState !== "visible" ? sinceCheck < CHECK_MS : live && sinceCheck < CHECK_MS) return;
      sinceCheck = 0;
      void this.sync();
    }, POLL_MS);
    return () => {
      this.#stopped = true;
      this.#generation += 1;
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", visible);
      for (const name of ["pointerdown", "keydown"]) window.removeEventListener(name, used);
      clearInterval(beat);
      clearInterval(poll);
      for (const timer of [...this.#timers, ...this.#late.values()]) clearTimeout(timer);
      this.#timers.clear();
      this.#late.clear();
      this.#disconnect?.();
      this.#disconnect = null;
    };
  }

  #after(ms: number, work: () => void): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      if (!this.#stopped) work();
    }, ms);
    this.#timers.add(timer);
  }

  /** Something didn't get through. Nobody announces it twice, so everything is asked for once more. */
  #lost(ms = 4_000): void {
    this.#soon("lost", ms, () => void this.sync());
  }

  /** Many events in a row lead to one request. */
  #soon(key: string, ms: number, work: () => void): void {
    if (this.#late.has(key) || this.#stopped) return;
    this.#late.set(key, setTimeout(() => {
      this.#late.delete(key);
      work();
    }, ms));
  }

  async #subscribe(attempt = 0): Promise<void> {
    const generation = ++this.#generation;
    const current = () => !this.#stopped && generation === this.#generation;
    const again = () => {
      if (current()) this.#after(Math.min(60_000, 1_000 * 2 ** attempt) * (0.7 + Math.random() * 0.6), () => void this.#subscribe(attempt + 1));
    };
    const answer = await api<LiveAnswer>("live");
    if (!current()) return;
    if (!answer.ok) {
      this.set({ connection: answer.code === "network" ? "offline" : "polling" });
      return again();
    }
    this.#take(answer.data);
    void this.#beat();
    const { live } = answer.data;
    if (!live) return this.set({ connection: "polling" });
    this.#after(Math.max(5_000, new Date(live.validUntil).getTime() - Date.now()) + Math.random() * 60_000, () => void this.#subscribe());
    this.#disconnect?.();
    this.#disconnect = null;
    try {
      const disconnect = await this.#connect(live, {
        event: (event) => current() && this.receive(event),
        up: (connected) => {
          if (!current()) return;
          this.set({ connection: connected ? "live" : navigator.onLine === false ? "offline" : "polling" });
          if (connected) void this.sync();
        },
      });
      if (current()) this.#disconnect = disconnect;
      else disconnect();
    } catch {
      if (current()) this.set({ connection: "polling" });
      again();
    }
  }

  #take({ me, badge, ringing, sound }: LiveAnswer): void {
    this.set({ me, badge, ringing, sound });
  }

  /** Asks for everything that may have been missed. */
  readonly sync = singleFlight(async () => {
    if (this.#stopped) return;
    const answer = await api<LiveAnswer>("live");
    if (!answer.ok) {
      if (answer.code === "network") this.set({ connection: "offline" });
      // A server in trouble isn't asked too often.
      else if (passing(answer.code)) this.#lost(15_000);
      return;
    }
    this.#take(answer.data);
    if (this.get().connection === "offline") this.set({ connection: this.#disconnect ? "live" : "polling" });
    await Promise.all([this.#listWanted ? this.refreshList() : null, ...[...this.#open.keys()].map((id) => this.#conversations.get(id)!.recover())]);
    for (const store of this.#conversations.values()) void store.flush();
  });

  async #beat(back = false): Promise<void> {
    if (!back && Date.now() - this.#lastBeat < 10_000) return;
    this.#lastBeat = Date.now();
    await api("live", { body: { active: document.visibilityState === "visible" && Date.now() - this.#lastInput < HEARTBEAT_MS * 4 } });
    if (document.visibilityState === "visible") void this.#loadPresence([...this.#watched.keys()]);
  }

  /* ── News ─────────────────────────────────────────────────────────────── */

  onEvent(listener: (event: ChatEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  receive(event: ChatEvent): void {
    switch (event.k) {
      case "conv":
        this.#conversations.get(event.c)?.heard(event.r);
        this.#refreshOne(event.c);
        break;
      case "list":
        this.#soon("list", 300, () => void this.refreshList());
        for (const id of this.#open.keys()) this.#soon(`detail:${id}`, 300, () => void this.#conversations.get(id)?.loadDetail());
        break;
      case "gone":
        this.#conversations.get(event.c)?.gone();
        this.set({ list: this.get().list?.filter((item) => item.id !== event.c) ?? null, ringing: this.get().ringing.filter((call) => call.conversationId !== event.c) });
        break;
      case "read":
      case "delivered":
        if (event.u === this.get().me) this.#refreshOne(event.c);
        else this.#conversations.get(event.c)?.personRead(event.u, event.s, event.k);
        break;
      case "typing":
        this.#typing(event.t ? `${event.c}:${event.t}` : event.c, event.u);
        break;
      case "call":
        this.#refreshOne(event.c);
        void this.#ringing(event.id);
        break;
      case "notify":
        this.#soon("badge", 400, () => void this.#loadBadge());
        break;
      case "presence":
        if (this.#watched.has(event.u)) void this.#loadPresence([event.u]);
        break;
    }
    for (const listener of [...this.#listeners]) listener(event);
  }

  async #loadBadge(): Promise<void> {
    const answer = await api<LiveAnswer>("live");
    if (answer.ok) this.#take(answer.data);
  }

  async #ringing(callId: string): Promise<void> {
    const call = await api<CallView>(`calls/${callId}`);
    // Not knowing isn't "no": it may be ringing.
    if (!call.ok && passing(call.code)) return this.#lost();
    const mine = call.ok && call.data.status !== "ended" && call.data.participants.some((person) => person.userId === this.get().me && person.status === "ringing") && ["ringing", "active"].includes(call.data.status);
    const others = this.get().ringing.filter((item) => item.id !== callId);
    this.set({ ringing: mine ? [...others, call.data] : others });
  }
  stopRinging(callId: string): void {
    this.set({ ringing: this.get().ringing.filter((call) => call.id !== callId) });
  }

  readonly #wrote = new Map<string, number>();
  #typing(key: string, userId: string): void {
    // News about typing can be overtaken by the message itself.
    if (Date.now() - (this.#wrote.get(`${key} ${userId}`) ?? 0) < 3_000) return;
    const people = this.#typingUntil.get(key) ?? new Map<string, ReturnType<typeof setTimeout>>();
    this.#typingUntil.set(key, people);
    clearTimeout(people.get(userId));
    const publish = () => this.set({ typing: { ...this.get().typing, [key]: [...people.keys()] } });
    const isNew = !people.has(userId);
    people.set(userId, setTimeout(() => {
      people.delete(userId);
      publish();
    }, TYPING_MS));
    if (isNew) publish();
  }
  /** Their message is here, so they are no longer writing it. */
  stopTyping(key: string, userId: string): void {
    this.#wrote.set(`${key} ${userId}`, Date.now());
    const people = this.#typingUntil.get(key);
    if (!people?.has(userId)) return;
    clearTimeout(people.get(userId));
    people.delete(userId);
    this.set({ typing: { ...this.get().typing, [key]: [...people.keys()] } });
  }

  /* ── List ─────────────────────────────────────────────────────────────── */

  wantList(): void {
    if (this.#listWanted) return;
    this.#listWanted = true;
    void this.refreshList(true);
  }

  async refreshList(first = false): Promise<void> {
    if (!this.#listWanted) return;
    const result = await api<ConversationSummary[]>(`conversations${first ? "?first=1" : ""}`);
    if (result.ok) return this.set({ list: result.data, listError: null });
    if (!this.get().list) this.set({ listError: result.message });
    if (passing(result.code)) this.#lost();
  }

  #refreshOne(id: string): void {
    if (!this.#listWanted) return this.#soon("badge", 1_000, () => void this.#loadBadge());
    // A window nobody looks at can wait.
    this.#soon(`one:${id}`, document.visibilityState === "visible" ? 250 : 3_000, async () => {
      const result = await api<ConversationSummary[]>(`conversations?only=${encodeURIComponent(id)}`);
      if (!result.ok) return passing(result.code) ? this.#lost() : undefined;
      const others = (this.get().list ?? []).filter((item) => item.id !== id);
      this.set({ list: [...result.data, ...others].sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)) });
      this.#soon("badge", 600, () => void this.#loadBadge());
    });
  }

  patchItem(id: string, patch: Partial<ConversationSummary>): void {
    this.set({ list: this.get().list?.map((item) => (item.id === id ? { ...item, ...patch } : item)) ?? null });
  }

  async updateSeat(id: string, change: Partial<Pick<ConversationSummary, "notify" | "mutedUntil" | "pinned" | "hidden" | "markedUnread">>): Promise<ApiResult<unknown>> {
    const before = this.get().list?.find((item) => item.id === id);
    this.patchItem(id, change);
    if (change.markedUnread) this.#conversations.get(id)?.forgetRead();
    const result = await api(`conversations/${id}/me`, { method: "PATCH", body: change });
    if (!result.ok && before) this.patchItem(id, before);
    if (result.ok) {
      this.#soon("badge", 300, () => void this.#loadBadge());
      if (this.#open.has(id)) void this.#conversations.get(id)?.loadDetail();
    }
    return result;
  }

  /** From the list, without opening it. */
  async markRead(id: string): Promise<void> {
    const item = this.get().list?.find((entry) => entry.id === id);
    if (!item) return;
    this.patchItem(id, { unread: 0, mentions: 0, markedUnread: false, lastReadSeq: item.lastSeq });
    const result = await api(`conversations/${id}/me`, { body: { do: "read", seq: item.lastSeq } });
    if (!result.ok) this.patchItem(id, item);
    this.#soon("badge", 300, () => void this.#loadBadge());
  }

  /* ── Conversations ────────────────────────────────────────────────────── */

  conversation(id: string): ConversationStore {
    let store = this.#conversations.get(id);
    if (!store) {
      store = new ConversationStore(id, {
        outgoing: readKept(id),
        keep: writeKept,
        onLost: () => this.#lost(),
        onWritten: (key, userId) => this.stopTyping(key, userId),
        onRead: (conversation, seq) => {
          const item = this.get().list?.find((entry) => entry.id === conversation);
          if (item && seq >= (item.last?.seq ?? 0)) this.patchItem(conversation, { unread: 0, mentions: 0, markedUnread: false, lastReadSeq: seq });
          this.#soon("badge", 900, () => void this.#loadBadge());
        },
      });
      this.#conversations.set(id, store);
    }
    return store;
  }

  /** On the screen: it is kept current until the returned function is called. */
  show(id: string): () => void {
    const store = this.conversation(id);
    this.#open.set(id, (this.#open.get(id) ?? 0) + 1);
    void store.open();
    return () => {
      const left = (this.#open.get(id) ?? 1) - 1;
      if (left > 0) return void this.#open.set(id, left);
      this.#open.delete(id);
      // The last ten stay, so going back and forth is instant.
      for (const [key, old] of this.#conversations) {
        if (this.#conversations.size <= 10) break;
        if (!this.#open.has(key) && old.get().outgoing.length === 0) this.#conversations.delete(key);
      }
      // Moves it to the end of that queue.
      this.#conversations.delete(id);
      this.#conversations.set(id, store);
    };
  }

  /* ── Presence ─────────────────────────────────────────────────────────── */

  watch(userIds: string[]): () => void {
    const fresh = userIds.filter((id) => !this.#watched.has(id));
    for (const id of userIds) this.#watched.set(id, (this.#watched.get(id) ?? 0) + 1);
    void this.#loadPresence(fresh);
    return () => {
      for (const id of userIds) {
        const left = (this.#watched.get(id) ?? 1) - 1;
        if (left > 0) this.#watched.set(id, left);
        else this.#watched.delete(id);
      }
    };
  }

  async #loadPresence(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const result = await api<PresenceView[]>(`presence?ids=${ids.slice(0, 200).map(encodeURIComponent).join(",")}`);
    if (result.ok) this.set({ presence: { ...this.get().presence, ...Object.fromEntries(result.data.map((person) => [person.userId, person])) } });
  }
}

/* Unsent messages survive a reload of this tab, and nothing longer. */
const KEPT = "meetingos.chat.unsent.";
function readKept(id: string): Outgoing[] {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEPT + id) ?? "[]") as Outgoing[];
    return kept.map((item) => (item.state === "failed" ? item : { ...item, state: "waiting" }));
  } catch {
    return [];
  }
}
function writeKept(id: string, outgoing: Outgoing[]): void {
  try {
    if (outgoing.length) sessionStorage.setItem(KEPT + id, JSON.stringify(outgoing));
    else sessionStorage.removeItem(KEPT + id);
  } catch {
    // Full or switched off: they stay in memory.
  }
}
