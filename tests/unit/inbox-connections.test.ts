import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/server/db";
import { completeConnection } from "@/lib/server/inbox/accounts";
import { deleteConversation, deleteDraft, saveDraft, sendDraft, setArchived, setLabel, setReadState } from "@/lib/server/inbox/operations";
import { timing } from "@/lib/server/inbox/providers/http";
import { startAuthorization } from "@/lib/server/inbox/providers/oauth";
import { recordEvent } from "@/lib/server/inbox/providers/watch";
import { beginDraftFile, completeDraftFile, removeDraftFile } from "@/lib/server/inbox/draft-files";
import { getDraft } from "@/lib/server/inbox/queries";
import { runSync, searchMailboxes } from "@/lib/server/inbox/sync";
import { memoryStorage } from "./communicate-fixtures";

/**
 * Connection, sync, triage and sending against a fake Gmail server that keeps
 * state. The database is real (throwaway schema); the provider is not.
 */

interface FakeMessage {
  id: string;
  labels: string[];
  messageId: string;
  subject: string;
  from: string;
}
const gmail = {
  threads: new Map<string, FakeMessage[]>(),
  history: 100,
  changed: [] as string[],
  scopes: "openid email https://www.googleapis.com/auth/gmail.modify",
  refuse: null as null | ((path: string) => Response | null),
  sends: 0,
  refreshes: 0,
  validToken: "access-1",
  lastMime: "",
  labels: [{ id: "Label_1", name: "Work", type: "user" }],
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
  const url = new URL(input);
  if (url.href.startsWith("https://oauth2.googleapis.com/token")) {
    const refused = gmail.refuse?.("token");
    if (refused) return refused;
    const form = init.body as URLSearchParams;
    if (form.get("grant_type") === "refresh_token") gmail.refreshes += 1;
    return reply({ access_token: gmail.validToken, refresh_token: "refresh-1", expires_in: 3600, scope: gmail.scopes });
  }
  if (url.hostname === "openidconnect.googleapis.com") return reply({ sub: "google-1", email: "owner@example.com", name: "Owner" });
  if (new Headers(init.headers).get("authorization") !== `Bearer ${gmail.validToken}`) return reply({}, 401);
  const path = url.pathname.replace(/^(\/upload)?\/gmail\/v1\/users\/me/, "");
  const refused = gmail.refuse?.(path);
  if (refused) return refused;
  const view = (id: string) => ({
    id,
    historyId: String(gmail.history),
    messages: gmail.threads.get(id)!.map((item, index) => ({
      id: item.id,
      threadId: id,
      labelIds: item.labels,
      snippet: item.subject,
      internalDate: String(Date.now() - 3_600_000 + index * 60_000),
      payload: {
        mimeType: "text/plain",
        headers: [
          { name: "From", value: item.from },
          { name: "To", value: "owner@example.com" },
          { name: "Subject", value: item.subject },
          { name: "Message-ID", value: item.messageId },
        ],
        body: { data: Buffer.from("Hello").toString("base64url") },
      },
    })),
  });
  if (path === "/labels") return reply({ labels: gmail.labels });
  if (path === "/profile") return reply({ historyId: String(gmail.history) });
  if (path === "/threads") {
    const words = /^"([^"]+)"/.exec(url.searchParams.get("q") ?? "")?.[1];
    if (words) return reply({ threads: [...gmail.threads].filter(([, items]) => items.some((item) => item.subject.includes(words))).map(([id]) => ({ id })) });
    const ids = [...gmail.threads.keys()];
    const offset = Number(url.searchParams.get("pageToken") ?? 0);
    return reply({ threads: ids.slice(offset, offset + 2).map((id) => ({ id })), nextPageToken: offset + 2 < ids.length ? String(offset + 2) : undefined });
  }
  if (path === "/history") return reply({ history: gmail.changed.map((threadId) => ({ messages: [{ threadId }] })), historyId: String(gmail.history) });
  if (path === "/messages/send") {
    gmail.sends += 1;
    let threadId: string | undefined;
    let mime: string;
    if (url.pathname.startsWith("/upload/")) {
      mime = Buffer.from(init.body as Uint8Array).toString("utf8");
      threadId = (JSON.parse(mime.split("\r\n\r\n")[1]!.split("\r\n")[0]!) as { threadId?: string }).threadId;
    } else {
      const body = JSON.parse(String(init.body)) as { raw: string; threadId?: string };
      threadId = body.threadId;
      mime = Buffer.from(body.raw, "base64url").toString("utf8");
    }
    gmail.lastMime = mime;
    const id = threadId ?? `sent-${gmail.sends}`;
    const sent = { id: `s${gmail.sends}`, labels: ["SENT"], messageId: /^Message-ID: (.*)$/m.exec(mime)![1]!.trim(), subject: /^Subject: (.*)$/m.exec(mime)![1]!.trim(), from: "owner@example.com" };
    gmail.threads.set(id, [...(gmail.threads.get(id) ?? []), sent]);
    if (lostAnswer) throw new TypeError("connection reset");
    return reply({ id: sent.id, threadId: id });
  }
  if (path === "/messages") {
    const wanted = url.searchParams.get("q")!.replace("rfc822msgid:", "");
    for (const [threadId, items] of gmail.threads) {
      const found = items.find((item) => item.messageId === `<${wanted}>`);
      if (found) return reply({ messages: [{ id: found.id, threadId }] });
    }
    return reply({});
  }
  const [, , id, action] = path.split("/");
  if (!gmail.threads.has(id!)) return reply({}, 404);
  if (action === "trash") return gmail.threads.delete(id!), reply({});
  if (action === "modify") {
    const { addLabelIds, removeLabelIds } = JSON.parse(String(init.body)) as { addLabelIds: string[]; removeLabelIds: string[] };
    gmail.threads.get(id!)!.forEach((item) => {
      item.labels = [...item.labels.filter((label) => !removeLabelIds.includes(label)), ...addLabelIds];
    });
    return reply({});
  }
  return reply(view(id!));
});
let lostAnswer = false;

const receive = (id: string, subject = `Subject ${id}`) => {
  gmail.threads.set(id, [{ id: `m-${id}`, labels: ["INBOX", "UNREAD"], messageId: `<${id}@x>`, subject, from: "Ada <ada@example.com>" }]);
  gmail.history += 1;
  gmail.changed = [id];
};
const stateOf = async (url: Promise<string>) => new URL(await url).searchParams.get("state")!;

let owner: { id: string };
let other: { id: string };
let account: Awaited<ReturnType<typeof load>>;
const load = () => prisma.connectedAccount.findFirstOrThrow({ where: { userId: owner.id, provider: "gmail" } });
const conversationOf = (externalThreadId: string) =>
  prisma.conversation.findFirstOrThrow({ where: { userId: owner.id, externalThreadId }, include: { inboxStates: true } });

beforeAll(async () => {
  timing.sleep = async () => undefined;
  process.env.APP_URL = "http://localhost:3004";
  process.env.GMAIL_CLIENT_ID = "test-client";
  process.env.GMAIL_CLIENT_SECRET = "test-secret";
  [owner, other] = await Promise.all(
    ["owner", "other"].map((name) => prisma.user.create({ data: { email: `${name}-${Date.now()}@test.local`, name }, select: { id: true } })),
  ) as [{ id: string }, { id: string }];
  ["t1", "t2", "t3"].forEach((id) => receive(id));
});
afterEach(() => {
  gmail.refuse = null;
  lostAnswer = false;
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: [owner.id, other.id] } } });
  await prisma.$disconnect();
});

describe("connecting a mailbox", () => {
  it("uses PKCE and the configured return address, and stores no plain state", async () => {
    const url = new URL(await startAuthorization(owner.id, "gmail", null));
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3004/api/inbox/oauth/gmail/callback");
    const stored = await prisma.oAuthState.findMany({ where: { userId: owner.id } });
    expect(JSON.stringify(stored)).not.toContain(url.searchParams.get("state"));
  });

  it("rejects another user's, an expired and a reused state", async () => {
    const state = await stateOf(startAuthorization(owner.id, "gmail", null));
    expect(await completeConnection(other.id, "gmail", { state, code: "c" })).toEqual({ ok: false, reason: "expired" });

    const late = await stateOf(startAuthorization(owner.id, "gmail", null));
    await prisma.oAuthState.updateMany({ where: { userId: owner.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await completeConnection(owner.id, "gmail", { state: late, code: "c" })).toEqual({ ok: false, reason: "expired" });

    const good = await stateOf(startAuthorization(owner.id, "gmail", null));
    expect((await completeConnection(owner.id, "gmail", { state: good, code: "c" })).ok).toBe(true);
    expect(await completeConnection(owner.id, "gmail", { state: good, code: "c" })).toEqual({ ok: false, reason: "expired" });
    account = await load();
  });

  it("refuses a connection without the needed permissions", async () => {
    const granted = gmail.scopes;
    gmail.scopes = "openid email";
    const state = await stateOf(startAuthorization(other.id, "gmail", null));
    expect(await completeConnection(other.id, "gmail", { state, code: "c" })).toEqual({ ok: false, reason: "permissions" });
    expect(await prisma.connectedAccount.count({ where: { userId: other.id } })).toBe(0);
    gmail.scopes = granted;
  });

  it("stores tokens encrypted", async () => {
    const connection = await prisma.providerConnection.findUniqueOrThrow({ where: { connectedAccountId: account.id } });
    expect(connection.accessTokenCipher).toBeTruthy();
    expect(JSON.stringify(connection)).not.toMatch(/access-1|refresh-1/);
  });
});

describe("synchronizing", () => {
  it("continues after an interruption without skipping or repeating mail", async () => {
    let pages = 0;
    gmail.refuse = (path) => (path === "/threads" && ++pages === 2 ? reply({}, 400) : null);
    expect((await runSync(account, "initial")).status).toBe("failed");
    expect(await prisma.conversation.count({ where: { userId: owner.id } })).toBe(2);
    expect((await load()).lastSyncAt).toBeNull();

    gmail.refuse = null;
    const resumed = await runSync(account, "initial");
    expect(resumed).toMatchObject({ status: "succeeded", complete: true, fetched: 1 });
    expect(await prisma.conversation.count({ where: { userId: owner.id } })).toBe(3);
  });

  it("imports only what changed, once", async () => {
    receive("t4", "New one");
    expect(await runSync(account, "incremental")).toMatchObject({ status: "succeeded", upserted: 1 });
    expect(await runSync(account, "incremental")).toMatchObject({ status: "succeeded", upserted: 0 });
    expect(await prisma.message.count({ where: { connectedAccountId: account.id } })).toBe(4);
  });

  it("lets only one run work on an account", async () => {
    const results = await Promise.all([runSync(account, "incremental"), runSync(account, "incremental")]);
    expect(results.map((result) => result.status).sort()).toEqual(["skipped", "succeeded"]);
  });

  it("finds deletions that no notification reported", async () => {
    gmail.threads.delete("t3");
    gmail.changed = [];
    expect(await runSync(account, "reconcile")).toMatchObject({ status: "succeeded", removed: 1 });
    expect(await prisma.conversation.count({ where: { userId: owner.id, externalThreadId: "t3" } })).toBe(0);
  });

  it("gets a new token when the old one stops working", async () => {
    gmail.validToken = "access-2";
    expect((await runSync(account, "incremental")).status).toBe("succeeded");
    expect(gmail.refreshes).toBe(1);
  });

  it("accepts each notification once", async () => {
    expect(await recordEvent("gmail", "event-1", account.id)).toBe(true);
    expect(await recordEvent("gmail", "event-1", account.id)).toBe(false);
  });
});

describe("triage", () => {
  it("changes the mailbox too, and goes back when the provider refuses", async () => {
    const conversation = await conversationOf("t1");
    expect((await setReadState(owner.id, [conversation.id], true)).ok).toBe(true);
    expect(gmail.threads.get("t1")![0]!.labels).not.toContain("UNREAD");

    gmail.refuse = (path) => (path.endsWith("/modify") ? reply({}, 400) : null);
    expect((await setArchived(owner.id, [conversation.id], true)).ok).toBe(false);
    expect((await conversationOf("t1")).inboxStates[0]!.archivedAt).toBeNull();
  });

  it("does not touch another user's conversation", async () => {
    const conversation = await conversationOf("t1");
    expect(await setReadState(other.id, [conversation.id], false)).toMatchObject({ ok: false, code: "not-found" });
    expect(await deleteConversation(other.id, conversation.id)).toMatchObject({ ok: false, code: "not-found" });
    expect(gmail.threads.has("t1")).toBe(true);
  });
});

describe("sending", () => {
  const draft = async (subject: string) => {
    const saved = await saveDraft(owner.id, { accountId: account.id, composeKind: "to", to: ["bob@example.com"], cc: [], bcc: [], subject, bodyPlain: "Hi" });
    if (!saved.ok) throw new Error(saved.message);
    return saved.data!.id;
  };

  it("sends once when two requests arrive together", async () => {
    const id = await draft("Once");
    const before = gmail.sends;
    await Promise.all([sendDraft(owner.id, id), sendDraft(owner.id, id), sendDraft(owner.id, id)]);
    expect(gmail.sends - before).toBe(1);
    expect(await sendDraft(owner.id, id)).toMatchObject({ ok: true, data: { alreadySent: true } });
    expect(gmail.sends - before).toBe(1);
  });

  it("recognizes a delivered message whose confirmation was lost", async () => {
    const id = await draft("Lost answer");
    const before = gmail.sends;
    lostAnswer = true;
    expect(await sendDraft(owner.id, id)).toMatchObject({ ok: false, code: "unconfirmed" });
    lostAnswer = false;
    expect((await sendDraft(owner.id, id)).ok).toBe(true);
    expect(gmail.sends - before).toBe(1);
  });

  it("does not resend an unconfirmed message unless asked to", async () => {
    const id = await draft("Never arrived");
    gmail.refuse = (path) => (path === "/messages/send" ? reply({}, 503) : null);
    expect(await sendDraft(owner.id, id)).toMatchObject({ code: "unconfirmed" });
    gmail.refuse = null;
    const before = gmail.sends;
    expect(await sendDraft(owner.id, id)).toMatchObject({ ok: false, code: "unconfirmed" });
    expect(gmail.sends).toBe(before);
    expect((await sendDraft(owner.id, id, { resendUnconfirmed: true })).ok).toBe(true);
    expect(gmail.sends).toBe(before + 1);
  });

  it("keeps the draft when the provider refuses it", async () => {
    const id = await draft("Refused");
    gmail.refuse = (path) => (path === "/messages/send" ? reply({}, 400) : null);
    expect(await sendDraft(owner.id, id)).toMatchObject({ ok: false, code: "send-failed" });
    expect(await prisma.draft.findUniqueOrThrow({ where: { id } })).toMatchObject({ state: "failed", bodyPlain: "Hi" });
  });
});

describe("files, labels and older mail", () => {
  const draftOf = async (userId = owner.id) => (await saveDraft(userId, { composeKind: "to", to: ["ada@example.com"], subject: "With a file", bodyPlain: "See this" })) as { ok: true; data: { id: string } };

  it("carries an uploaded file to the provider and removes it afterwards", async () => {
    const store = memoryStorage();
    const { data: draft } = await draftOf();
    const permit = await beginDraftFile(owner.id, draft.id, { fileName: "plan.txt", sizeBytes: 5 });
    if (!permit.ok) throw new Error(permit.message);
    // Not there yet: doesn't count, isn't shown.
    expect(await completeDraftFile(owner.id, permit.data.fileId)).toMatchObject({ ok: false });
    expect((await getDraft(owner.id, draft.id))!.files).toEqual([]);
    store.put(permit.data.uploadUrl, Buffer.from("bytes"), "text/plain");
    expect(await completeDraftFile(other.id, permit.data.fileId)).toMatchObject({ ok: false, status: 404 });
    expect(await completeDraftFile(owner.id, permit.data.fileId)).toMatchObject({ ok: true });
    expect((await getDraft(owner.id, draft.id))!.files).toMatchObject([{ fileName: "plan.txt", sizeBytes: 5 }]);

    expect((await sendDraft(owner.id, draft.id)).ok).toBe(true);
    expect(gmail.lastMime).toContain('filename="plan.txt"');
    expect(gmail.lastMime).toContain(Buffer.from("bytes").toString("base64"));
    expect(store.files.size).toBe(0);
    expect(await prisma.draftFile.count({ where: { draftId: draft.id } })).toBe(0);
  });

  it("keeps the file when sending fails, and lets nobody else near a draft", async () => {
    const store = memoryStorage();
    const { data: draft } = await draftOf();
    expect(await beginDraftFile(other.id, draft.id, { fileName: "x.txt", sizeBytes: 1 })).toMatchObject({ ok: false, status: 404 });
    expect(await beginDraftFile(owner.id, draft.id, { fileName: "big.zip", sizeBytes: 19 * 1024 * 1024 })).toMatchObject({ ok: false, status: 400 });
    const permit = await beginDraftFile(owner.id, draft.id, { fileName: "x.txt", sizeBytes: 1 });
    if (!permit.ok) throw new Error(permit.message);
    store.put(permit.data.uploadUrl, Buffer.from("x"), "text/plain");
    await completeDraftFile(owner.id, permit.data.fileId);
    gmail.refuse = (path) => (path === "/messages/send" ? reply({}, 400) : null);
    expect((await sendDraft(owner.id, draft.id)).ok).toBe(false);
    gmail.refuse = null;
    expect(store.files.size).toBe(1);
    expect(await removeDraftFile(other.id, permit.data.fileId)).toMatchObject({ ok: false });
    expect((await deleteDraft(owner.id, draft.id)).ok).toBe(true);
    expect(store.files.size).toBe(0);
  });

  it("knows the mailbox's labels and sets them there first", async () => {
    gmail.threads.set("lab", [{ id: "m-lab", labels: ["INBOX", "Label_1"], messageId: "<lab@x>", subject: "Labelled", from: "Ada <ada@example.com>" }]);
    gmail.history += 1;
    gmail.changed = ["lab"];
    await runSync(account, "incremental");
    expect(JSON.parse((await load()).labelsJson)).toEqual([{ id: "Label_1", name: "Work" }]);
    const conversation = await conversationOf("lab");
    expect(conversation.labels).toEqual(["Label_1"]);
    expect((await setLabel(other.id, conversation.id, "Label_1", false)).ok).toBe(false);
    expect((await setLabel(owner.id, conversation.id, "TRASH", true)).ok).toBe(false);
    expect((await setLabel(owner.id, conversation.id, "Label_1", false)).ok).toBe(true);
    expect(gmail.threads.get("lab")![0]!.labels).toEqual(["INBOX"]);
    expect((await conversationOf("lab")).labels).toEqual([]);
  });

  it("finds mail that was never imported", async () => {
    gmail.threads.set("old", [{ id: "m-old", labels: [], messageId: "<old@x>", subject: "Ancient contract", from: "Ada <ada@example.com>" }]);
    expect(await searchMailboxes(other.id, "Ancient")).toEqual({ added: 0, failed: null });
    expect(await searchMailboxes(owner.id, "Ancient")).toEqual({ added: 1, failed: null });
    expect((await conversationOf("old")).subject).toBe("Ancient contract");
    expect(await searchMailboxes(owner.id, "Ancient")).toEqual({ added: 0, failed: null });
  });
});

it("asks for a reconnect when access was withdrawn, and keeps the mail", async () => {
  await prisma.providerConnection.update({ where: { connectedAccountId: account.id }, data: { tokenExpiresAt: new Date(0) } });
  gmail.refuse = (path) => (path === "token" ? reply({ error: "invalid_grant" }, 400) : null);
  expect((await runSync(account, "incremental")).status).toBe("failed");
  expect((await load()).status).toBe("needs-reconnect");
  expect(await prisma.conversation.count({ where: { userId: owner.id } })).toBeGreaterThan(0);
});
