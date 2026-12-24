import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cornerByKey, cornerPosition, fitTiles, nearestCorner, tileLimit } from "@/lib/communicate/call-layout";
import { rememberCall, takeCall } from "@/lib/communicate/call-resume";
import { codeBlock, mark, markLines, newLine, type Edit } from "@/lib/communicate/formatting";
import { api } from "@/lib/communicate/client";
import { singleFlight } from "@/lib/communicate/store";

const memory = () => {
  const kept = new Map<string, string>();
  return new Proxy({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }, { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: (_, key) => (kept.has(key as string) ? { enumerable: true, configurable: true, value: kept.get(key as string) } : undefined) });
};
const page = new EventTarget();
beforeEach(() => {
  vi.stubGlobal("localStorage", memory());
  vi.stubGlobal("sessionStorage", memory());
  vi.stubGlobal("window", page);
});
afterEach(() => vi.unstubAllGlobals());

const after = (text: string, edit: Edit) => text.slice(0, edit.from) + edit.insert + text.slice(edit.to);

describe("pictures of a call", () => {
  it("use the space, stay inside it and keep a natural shape", () => {
    for (const [width, height] of [[1600, 800], [1000, 600], [375, 600], [320, 200]] as const) {
      for (let count = 1; count <= 16; count += 1) {
        const grid = fitTiles(count, width, height);
        const rows = Math.ceil(count / grid.columns);
        expect(grid.width * grid.columns + 8 * (grid.columns - 1)).toBeLessThanOrEqual(width);
        expect(grid.height * rows + 8 * (rows - 1)).toBeLessThanOrEqual(height);
        expect(grid.width / grid.height).toBeLessThan(1.82);
        expect(grid.width / grid.height).toBeGreaterThan(0.7);
      }
    }
    expect(fitTiles(2, 1600, 800).columns).toBe(2);
    expect(fitTiles(2, 375, 700).columns).toBe(1);
    expect(fitTiles(3, 0, 0).width).toBe(0);
    expect(tileLimit(375)).toBeLessThan(tileLimit(1600));
  });
  it("sit in a corner without covering what must stay reachable", () => {
    const view = { width: 1000, height: 700 };
    const size = { width: 320, height: 300 };
    const insets = { top: 60, right: 12, bottom: 90, left: 12 };
    expect(cornerPosition("bottom-right", size, view, insets)).toEqual({ x: 668, y: 310 });
    expect(cornerPosition("top-left", size, view, insets)).toEqual({ x: 12, y: 60 });
    // Too little room: the top stays on screen.
    expect(cornerPosition("bottom-right", size, { width: 300, height: 320 }, insets)).toEqual({ x: 12, y: 60 });
    expect(nearestCorner({ x: 500, y: 100 }, { x: 0, y: 0 }, size, view)).toBe("top-right");
    expect(nearestCorner({ x: 400, y: 100 }, { x: -3, y: 0 }, size, view)).toBe("top-left");
    expect(cornerByKey("top-left", "ArrowDown")).toBe("bottom-left");
    expect(cornerByKey("top-left", "a")).toBeNull();
  });
});

describe("a call across a reload", () => {
  const call = { callId: "c", me: "ada", mic: false, camera: true, screen: "window" as const };
  it("is taken up once, by the same person, soon enough", () => {
    rememberCall(call, 1_000);
    expect(takeCall("ada", 5_000)).toMatchObject(call);
    expect(takeCall("ada", 5_000)).toBeNull();
    rememberCall(call, 1_000);
    expect(takeCall("ben", 2_000)).toBeNull();
    rememberCall(call, 1_000);
    expect(takeCall("ada", 27_000)).toBeNull();
  });
});

describe("formatting", () => {
  it("marks words, and takes the marks away again", () => {
    const bold = mark("say it loud", 4, 6, "bold");
    expect(after("say it loud", bold)).toBe("say **it** loud");
    expect(bold.select).toEqual([6, 8]);
    expect(after("say **it** loud", mark("say **it** loud", 6, 8, "bold"))).toBe("say it loud");
    expect(after("say **it** loud", mark("say **it** loud", 4, 10, "bold"))).toBe("say it loud");
    // Spaces at the ends would break the marks.
    expect(after("a word here", mark("a word here", 1, 7, "italic"))).toBe("a _word_ here");
    expect(mark("", 0, 0, "code")).toEqual({ from: 0, to: 0, insert: "``", select: [1, 1] });
  });
  it("turns lines into lists and quotes, and back", () => {
    expect(after("a\nb\nc", markLines("a\nb\nc", 0, 3, "bullets"))).toBe("- a\n- b\nc");
    expect(after("- a\n- b", markLines("- a\n- b", 0, 7, "numbers"))).toBe("1. a\n2. b");
    expect(after("> a", markLines("> a", 3, 3, "quote"))).toBe("a");
    expect(after("x code y", codeBlock("x code y", 2, 6))).toBe("x \n```\ncode\n```\n y");
  });
  it("goes on with a list on a new line, until an empty item", () => {
    expect(after("- a", newLine("- a", 3)!)).toBe("- a\n- ");
    expect(after("9. a", newLine("9. a", 4)!)).toBe("9. a\n10. ");
    expect(after("- a\n- ", newLine("- a\n- ", 6)!)).toBe("- a\n");
    expect(newLine("plain", 5)).toBeNull();
    expect(newLine("2.5 is a number", 15)).toBeNull();
  });
});

describe("drafts", () => {
  const load = async () => {
    vi.resetModules();
    return import("@/lib/communicate/drafts");
  };
  it("survive a reload, belong to one person, and go when sent", async () => {
    const first = await load();
    const place = first.draftPlace("ada", "room", "room");
    place.change({ text: "Half a thou", picked: [{ id: "b", name: "Ben" }] });
    expect(first.draftPlace("ada", "room", "room")).toBe(place);
    const again = await load();
    expect(again.draftPlace("ada", "room", "room").get().draft).toMatchObject({ text: "Half a thou", picked: [{ id: "b", name: "Ben" }] });
    expect(again.hasDraft("ada", "room")).toBe(true);
    expect(again.hasDraft("ben", "room")).toBe(false);
    expect(again.draftPlace("ben", "room", "room").get().draft.text).toBe("");
    again.draftPlace("ada", "room", "room").clear();
    expect(again.hasDraft("ada", "room")).toBe(false);
    expect((await load()).draftPlace("ada", "room", "room").get().draft.text).toBe("");
  });
  it("take over what the earlier version kept, once", async () => {
    sessionStorage.setItem("meetingos.chat.draft.room", JSON.stringify({ text: "old", picked: [] }));
    expect((await load()).draftPlace("ada", "room", "room").get().draft.text).toBe("old");
    expect(sessionStorage.getItem("meetingos.chat.draft.room")).toBeNull();
  });
  it("are forgotten on signing out, and survive unreadable storage", async () => {
    const drafts = await load();
    drafts.draftPlace("ada", "room", "room").change({ text: "secret" });
    drafts.forgetDrafts();
    expect(drafts.hasDraft("ada", "room")).toBe(false);
    localStorage.setItem("meetingos.chat.draft:ada:room", "{broken");
    expect(drafts.draftPlace("ada", "room", "room").get().draft.text).toBe("");
  });
  it("ask before the page goes only while something is under way", async () => {
    const { guardLeaving } = await load();
    const leaving = () => {
      const event = new Event("beforeunload", { cancelable: true });
      page.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leaving()).toBe(false);
    const [one, two] = [guardLeaving(), guardLeaving()];
    one();
    one();
    expect(leaving()).toBe(true);
    two();
    expect(leaving()).toBe(false);
  });
});

describe("requests on a bad connection", () => {
  const hang = (_: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("", "AbortError"))));

  it("count as lost when no answer comes, so that they are asked again", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", hang);
    const waiting = api("live");
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await waiting).toMatchObject({ ok: false, code: "network" });
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it("are told apart from those somebody cancelled", async () => {
    vi.stubGlobal("fetch", hang);
    const by = new AbortController();
    const waiting = api("live", { signal: by.signal });
    by.abort();
    expect(await waiting).toMatchObject({ code: "aborted" });
    vi.unstubAllGlobals();
  });
  it("don't block the next catching-up after an error", async () => {
    const work = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue(undefined);
    const sync = singleFlight(work);
    await expect(sync()).rejects.toThrow("x");
    await sync();
    expect(work).toHaveBeenCalledTimes(2);
  });
});
