import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { devAdapter } from "@/lib/inbox/providers/dev/adapter";
import { deleteFile, saveFile, serveFile, setPartStore, type PartStore } from "@/lib/server/meetings/files";
import { clientIp } from "@/lib/server/rate-limit";

const kept = new Map<string, Uint8Array>();
let failAt: string | null = null;
const memory: PartStore = {
  async put(key, part) {
    if (failAt && key.endsWith(failAt)) throw new Error("storage is down");
    kept.set(key, new Uint8Array(await part.arrayBuffer()));
  },
  async read(key, start, end) {
    const bytes = kept.get(key);
    if (!bytes || end >= bytes.length) throw new Error(`bad read ${key} ${start}-${end}`);
    return new Blob([bytes.slice(start, end + 1)]).stream() as ReadableStream<Uint8Array>;
  },
  async remove(keys) {
    for (const key of keys) kept.delete(key);
  },
};

const content = Uint8Array.from({ length: 25 }, (_, index) => index);
const serve = (name: string | null, range?: string) =>
  serveFile(new Request("http://t/", { headers: range ? { range } : {} }), "recordings", name, { mimeType: "video/webm", fileName: "a.webm", inline: true });
const bytesOf = async (response: Response) => [...new Uint8Array(await response.arrayBuffer())];

describe("meeting files in parts", () => {
  beforeEach(() => {
    kept.clear();
    failAt = null;
    setPartStore(memory);
  });
  afterEach(() => setPartStore(null));

  it("splits a file and puts it together again", async () => {
    const { name, bytes } = await saveFile("recordings", new Blob([content]), "webm", 10);
    expect(bytes).toBe(25);
    expect([...kept.values()].map((part) => part.length)).toEqual([10, 10, 5]);
    const response = await serve(name);
    expect([response.status, response.headers.get("content-length")]).toEqual([200, "25"]);
    expect(await bytesOf(response)).toEqual([...content]);
  });

  it.each([
    ["bytes=8-12", 8, 12],
    ["bytes=10-19", 10, 19],
    ["bytes=0-0", 0, 0],
    ["bytes=9-", 9, 24],
    ["bytes=-6", 19, 24],
    ["bytes=24-900", 24, 24],
  ])("answers %s across the seams", async (range, start, end) => {
    const { name } = await saveFile("recordings", new Blob([content]), "webm", 10);
    const response = await serve(name, range);
    expect([response.status, response.headers.get("content-range")]).toEqual([206, `bytes ${start}-${end}/25`]);
    expect(await bytesOf(response)).toEqual([...content.slice(start, end + 1)]);
  });

  it("refuses a range outside the file", async () => {
    const { name } = await saveFile("recordings", new Blob([content]), "webm", 10);
    expect((await serve(name, "bytes=25-")).status).toBe(416);
  });

  it("leaves nothing behind when storing or deleting", async () => {
    failAt = "/3";
    await expect(saveFile("recordings", new Blob([content]), "webm", 10)).rejects.toThrow("storage is down");
    expect(kept.size).toBe(0);
    failAt = null;
    const { name } = await saveFile("recordings", new Blob([content]), "webm", 10);
    await deleteFile("recordings", name);
    expect(kept.size).toBe(0);
  });

  it("still serves and deletes a file an earlier version kept on disk", async () => {
    const name = "file-storage-test.webm";
    const file = path.join(process.cwd(), "storage", "recordings", name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
    try {
      expect(await bytesOf(await serve(name, "bytes=2-4"))).toEqual([2, 3, 4]);
      await deleteFile("recordings", name);
      expect((await serve(name)).status).toBe(404);
    } finally {
      await rm(file, { force: true });
    }
  });

  it("finds nothing under a name that isn't ours", async () => {
    for (const name of [null, "../../.env", "a/b.webm"]) expect((await serve(name)).status).toBe(404);
  });
});

describe("sample mailbox attachments", () => {
  it("are named in the list and fetched on request", async () => {
    const account = { userId: "u", connectedAccountId: `file-storage-test-${Date.now()}`, externalAccountId: "x", emailAddress: "a@t.invalid", displayName: "A" };
    try {
      const { threads } = await devAdapter.listThreads(account, null);
      const message = threads.flatMap((thread) => thread.messages).find((item) => item.attachments?.length)!;
      const [attachment] = message.attachments!;
      expect(attachment).not.toHaveProperty("contentBase64");
      const bytes = await devAdapter.fetchAttachment!(account, message.externalId, attachment!.externalId!);
      expect(bytes.byteLength).toBe(attachment!.sizeBytes);
      expect(bytes.byteLength).toBeGreaterThan(0);
      await expect(devAdapter.fetchAttachment!(account, message.externalId, "99")).rejects.toThrow();
    } finally {
      await rm(path.join(process.cwd(), ".data", "dev-mailbox", `${account.connectedAccountId}.json`), { force: true });
    }
  });
});

describe("the caller's address", () => {
  const from = (value: string) => clientIp(new Request("http://t/", { headers: { "x-forwarded-for": value } }));
  afterEach(() => delete process.env.TRUSTED_PROXY_HOPS);

  it("is the one our proxy added, not one the caller made up", () => {
    expect(from("1.1.1.1")).toBe("1.1.1.1");
    expect(from("6.6.6.6, 1.1.1.1")).toBe("1.1.1.1");
    process.env.TRUSTED_PROXY_HOPS = "2";
    expect(from("6.6.6.6, 1.1.1.1, 10.0.0.1")).toBe("1.1.1.1");
  });
});
