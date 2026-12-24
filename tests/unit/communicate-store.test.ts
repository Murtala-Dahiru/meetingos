import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationStore, singleFlight } from "@/lib/communicate/store";
import type { MessageView } from "@/lib/communicate/model";

/** A tiny server with the same promises as the real one: numbered messages, one per clientId, changes since a revision. */
class FakeServer {
  revision = 0;
  rows: MessageView[] = [];
  up = true;
  /** Do the work but lose the answer. */
  loseAnswers = 0;
  sends: string[] = [];
  members: { id: string; guest: boolean }[] = [{ id: "other", guest: false }];

  add(patch: Partial<MessageView> = {}): MessageView {
    this.revision += 1;
    const seq = this.rows.length + 1;
    const row = { id: `m${seq}`, clientId: `c${seq}`, conversationId: "x", seq, revision: this.revision, kind: "text", body: `text ${seq}`, meta: {}, senderId: "other", senderName: "Other", createdAt: "", editedAt: null, deletedAt: null, threadRootId: null, alsoInMain: false, replyTo: null, replyCount: 0, lastReplyAt: null, threadPeople: [], resolvedAt: null, pinnedAt: null, files: [], reactions: [], mentions: [], saved: false, ...patch } as MessageView;
    this.rows.push(row);
    return row;
  }
  change(id: string, patch: Partial<MessageView>) {
    this.revision += 1;
    this.rows = this.rows.map((row) => (row.id === id ? { ...row, ...patch, revision: this.revision } : row));
  }
  main = () => this.rows.filter((row) => !row.threadRootId || row.alsoInMain);

  handle = async (url: string, init?: RequestInit): Promise<Response> => {
    await Promise.resolve();
    if (!this.up) throw new TypeError("offline");
    const data = this.answer(new URL(url, "http://x"), init);
    if (this.loseAnswers > 0) {
      this.loseAnswers -= 1;
      throw new TypeError("connection reset");
    }
    return Response.json(data);
  };
  answer(url: URL, init?: RequestInit): unknown {
    const ok = (data: unknown) => ({ ok: true, data });
    const path = url.pathname.replace("/api/communicate/conversations/x", "");
    if (path === "") return ok({ id: "x", joined: true, unread: 2, lastReadSeq: 1, members: this.members, markedUnread: false });
    if (path === "/messages" && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { clientId: string; body: string; threadRootId: string | null };
      this.sends.push(body.body);
      if (body.body === "refuse me") return { ok: false, code: "forbidden", message: "No." };
      return ok(this.rows.find((row) => row.clientId === body.clientId) ?? this.add({ clientId: body.clientId, body: body.body, senderId: "me", threadRootId: body.threadRootId }));
    }
    if (path === "/messages") {
      const [since, before, after, around] = ["since", "before", "after", "around"].map((name) => (url.searchParams.has(name) ? Number(url.searchParams.get(name)) : null));
      if (since != null) return ok({ messages: this.rows.filter((row) => row.revision > since), revision: this.revision, reset: false });
      const main = this.main();
      const page = before != null ? main.filter((row) => row.seq < before).slice(-40) : after != null ? main.filter((row) => row.seq > after).slice(0, 40) : around != null ? main.filter((row) => Math.abs(row.seq - around) <= 20) : main.slice(-40);
      return ok({ messages: page, revision: this.revision, hasOlder: (page[0]?.seq ?? 1) > 1, hasNewer: page.at(-1) !== main.at(-1) });
    }
    const [, , id] = path.split("/");
    const row = this.rows.find((item) => item.id === id);
    if (url.searchParams.get("view") === "thread") return ok({ root: row, replies: this.rows.filter((item) => item.threadRootId === id), hasOlder: false, following: true, lastReadSeq: 0, revision: this.revision });
    if (init?.method === "PATCH") return { ok: false, code: "forbidden", message: "No." };
    return ok(row);
  }
}

let server: FakeServer;
beforeEach(() => {
  server = new FakeServer();
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => server.handle(url, init));
});
afterEach(() => vi.unstubAllGlobals());

const texts = (store: ConversationStore) => store.get().messages.map((message) => message.body);
const settle = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("a conversation in the window", () => {
  it("opens at the end, pages back without gaps or doubles, and marks where new messages start", async () => {
    for (let i = 0; i < 95; i++) server.add();
    const store = new ConversationStore("x");
    await store.open();
    expect(store.get()).toMatchObject({ hasOlder: true, hasNewer: false, readUntil: 1 });
    await store.loadOlder();
    await store.loadOlder();
    expect(store.get().messages.map((message) => message.seq)).toEqual(Array.from({ length: 95 }, (_, index) => index + 1));
    expect(store.get().hasOlder).toBe(false);
  });

  it("catches up with everything missed: new, edited and deleted", async () => {
    const [a, b] = [server.add(), server.add()];
    const store = new ConversationStore("x");
    await store.open();
    server.change(a.id, { body: "edited" });
    server.change(b.id, { body: "", deletedAt: "now" });
    server.add({ body: "new" });
    store.heard(server.revision);
    await settle();
    expect(texts(store)).toEqual(["edited", "", "new"]);
    // Late and repeated news change nothing.
    store.heard(1);
    store.heard(server.revision);
    await settle();
    expect(store.get().messages).toHaveLength(3);
  });

  it("learns that a guest joined as soon as it says so, before anybody writes on", async () => {
    server.add();
    const store = new ConversationStore("x");
    await store.open();
    server.members = [...server.members, { id: "client", guest: true }];
    server.add({ kind: "system", senderId: null, body: "" });
    store.heard(server.revision);
    await settle();
    expect(store.get().detail?.members.map((member) => member.id)).toEqual(["other", "client"]);
  });

  it("says who has finished writing, and where", async () => {
    server.add();
    const written: string[] = [];
    const store = new ConversationStore("x", { onWritten: (key, userId) => written.push(`${key} ${userId}`) });
    await store.open();
    server.add({ createdAt: new Date().toISOString() });
    server.add({ createdAt: new Date().toISOString(), senderId: "third", threadRootId: "m1" });
    server.change("m1", { replyCount: 1 });
    store.heard(server.revision);
    await settle();
    expect(written).toEqual(["x other", "x:m1 third"]);
  });

  it("does not put a new message below an old stretch, as if nothing were between", async () => {
    for (let i = 0; i < 200; i++) server.add();
    const store = new ConversationStore("x");
    await store.open();
    expect(await store.jumpTo("m60")).toBe(true);
    expect(store.get()).toMatchObject({ hasNewer: true, focus: { id: "m60" } });
    server.add({ body: "much later" });
    server.change("m61", { body: "edited in view" });
    server.change("m5", { body: "edited out of view" });
    store.heard(server.revision);
    await settle();
    expect(texts(store)).not.toContain("much later");
    expect(texts(store)).not.toContain("edited out of view");
    expect(texts(store)).toContain("edited in view");
  });

  it("keeps what was written offline, in order, and sends it once", async () => {
    const store = new ConversationStore("x");
    await store.open();
    server.up = false;
    store.send({ body: "one" });
    store.send({ body: "two" });
    await settle();
    expect(store.get().outgoing.map((item) => item.state)).toEqual(["waiting", "waiting"]);
    server.up = true;
    // The first answer gets lost: the message is there, but the window doesn't know.
    server.loseAnswers = 1;
    await store.flush();
    expect(store.get().outgoing.map((item) => item.body)).toEqual(["one", "two"]);
    await store.flush();
    expect(server.rows.map((row) => row.body)).toEqual(["one", "two"]);
    expect(store.get().outgoing).toEqual([]);
    expect(texts(store)).toEqual(["one", "two"]);
  });

  it("shows a refused message as failed, without holding up the next", async () => {
    const store = new ConversationStore("x");
    await store.open();
    const id = store.send({ body: "refuse me" });
    store.send({ body: "fine" });
    await settle();
    expect(store.get().outgoing).toMatchObject([{ clientId: id, state: "failed", problem: "No." }]);
    expect(texts(store)).toEqual(["fine"]);
    expect(store.discard(id)?.body).toBe("refuse me");
    expect(store.get().outgoing).toEqual([]);
  });

  it("never shows a message twice when the news overtakes the answer", async () => {
    const store = new ConversationStore("x");
    await store.open();
    const id = store.send({ body: "quick" });
    server.add({ clientId: id, body: "quick", senderId: "me" });
    store.heard(server.revision);
    await settle();
    expect(texts(store)).toEqual(["quick"]);
    expect(store.get().outgoing).toEqual([]);
  });

  it("takes back what the server refused", async () => {
    const message = server.add();
    const store = new ConversationStore("x");
    await store.open();
    const acting = store.react(message.id, "👍", true);
    expect(store.get().messages[0]!.reactions).toMatchObject([{ emoji: "👍", count: 1, mine: true }]);
    expect((await acting).ok).toBe(false);
    expect(store.get().messages[0]!.reactions).toEqual([]);
  });

  it("keeps replies in their thread", async () => {
    const root = server.add();
    const store = new ConversationStore("x");
    await store.open();
    await store.openThread(root.id);
    server.add({ threadRootId: root.id, body: "reply" });
    server.add({ threadRootId: root.id, body: "for all", alsoInMain: true });
    server.change(root.id, { replyCount: 2 });
    store.heard(server.revision);
    await settle();
    expect(texts(store)).toEqual(["text 1", "for all"]);
    expect(store.get().threads[root.id]).toMatchObject({ root: { replyCount: 2 }, replies: [{ body: "reply" }, { body: "for all" }] });
    store.send({ body: "mine", threadRootId: root.id });
    await settle();
    expect(store.get().threads[root.id]!.replies.map((reply) => reply.body)).toEqual(["reply", "for all", "mine"]);
    expect(texts(store)).not.toContain("mine");
  });

  it("says so when announced news couldn't be fetched, and gets it the next time", async () => {
    server.add({ body: "before" });
    const lost = vi.fn();
    const store = new ConversationStore("x", { onLost: lost });
    await store.open();
    server.add({ body: "missed" });
    server.up = false;
    store.heard(server.revision);
    await settle();
    expect(lost).toHaveBeenCalledTimes(1);
    server.up = true;
    await store.catchUp();
    expect(texts(store)).toEqual(["before", "missed"]);
  });

  it("loads by itself once the server is back, without a click", async () => {
    server.add({ body: "hello" });
    const lost = vi.fn();
    const store = new ConversationStore("x", { onLost: lost });
    server.up = false;
    await store.open();
    expect(store.get()).toMatchObject({ loaded: false, error: { code: "network" } });
    expect(lost).toHaveBeenCalled();
    server.up = true;
    await store.recover();
    expect(store.get().error).toBeNull();
    expect(texts(store)).toEqual(["hello"]);
    // Losing access is final.
    store.gone();
    await store.recover();
    expect(store.get().error?.code).toBe("not-found");
  });

  it("empties itself when access ends", async () => {
    server.add({ body: "secret" });
    const store = new ConversationStore("x");
    await store.open();
    store.gone();
    expect(JSON.stringify(store.get())).not.toContain("secret");
    expect(store.get().error?.code).toBe("not-found");
  });
});

it("runs once more, and only once, for calls that came meanwhile", async () => {
  let runs = 0;
  const run = singleFlight(async () => {
    runs += 1;
    await Promise.resolve();
  });
  await Promise.all([run(), run(), run(), run()]);
  expect(runs).toBe(2);
  await run();
  expect(runs).toBe(3);
});
