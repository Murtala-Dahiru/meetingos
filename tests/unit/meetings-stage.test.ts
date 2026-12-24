import { describe, expect, it } from "vitest";
import { judgeVideo, type VideoLayer, type VideoWatch } from "@/lib/live/frozen-video";
import { keepOrder, layoutStage, nextSpeaker, type StageInput, type StageLayout } from "@/lib/meetings/stage-layout";

const people = (count: number) => Array.from({ length: count }, (_, index) => `p${index}`);
const SCREENS = [
  { name: "phone", width: 375, height: 560 },
  { name: "phone, sideways", width: 740, height: 260 },
  { name: "tablet", width: 768, height: 860 },
  { name: "laptop", width: 1240, height: 640 },
  { name: "large", width: 2400, height: 1200 },
];
const lay = (screen: { width: number; height: number }, input: Partial<StageInput>) =>
  layoutStage({ ...screen, ids: people(3), self: "p0", main: null, view: "gallery", content: false, ...input });

function expectTidy(layout: StageLayout, screen: { width: number; height: number }) {
  const boxes = [...layout.tiles.filter((tile) => tile.role !== "self"), ...(layout.content ? [layout.content] : [])];
  for (const box of [...boxes, ...layout.tiles]) {
    expect(box.width).toBeGreaterThan(30);
    expect(box.height).toBeGreaterThan(30);
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.y).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width).toBeLessThanOrEqual(screen.width + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(screen.height + 1);
  }
  boxes.forEach((a, index) => {
    for (const b of boxes.slice(index + 1)) {
      const apart = a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;
      expect(apart).toBe(true);
    }
  });
}

describe("the stage of a meeting", () => {
  for (const screen of SCREENS) {
    it(`keeps every picture inside and apart: ${screen.name}`, () => {
      for (const count of [1, 2, 3, 4, 5, 7, 9, 12, 16, 17, 30, 49]) {
        for (const view of ["gallery", "speaker"] as const) {
          for (const content of [false, true]) expectTidy(lay(screen, { ids: people(count), view, content, main: "p1" }), screen);
        }
      }
    });
  }

  it("gives the other person the whole stage when two people talk", () => {
    const { tiles } = lay(SCREENS[3]!, { ids: ["me", "you"], self: "me" });
    expect(tiles.map((tile) => [tile.id, tile.role])).toEqual([["you", "main"], ["me", "self"]]);
    expect(tiles[0]).toMatchObject({ x: 0, y: 0, width: 1240, height: 640 });
    expect(tiles[1]!.width).toBeLessThan(270);
  });

  it("shows two others side by side when the own picture is hidden", () => {
    expect(lay(SCREENS[3]!, { ids: ["a", "b"], self: null }).tiles.map((tile) => tile.role)).toEqual(["grid", "grid"]);
  });

  it("leaves most of the room to what is presented", () => {
    for (const screen of SCREENS) {
      const { content } = lay(screen, { ids: people(8), content: true });
      expect((content!.width * content!.height) / (screen.width * screen.height)).toBeGreaterThan(0.65);
    }
  });

  it("puts the speaker large and the others in a strip", () => {
    const { tiles } = lay(SCREENS[3]!, { ids: people(5), view: "speaker", main: "p3" });
    expect(tiles[0]).toMatchObject({ id: "p3", role: "main" });
    expect(tiles.slice(1).every((tile) => tile.role === "strip")).toBe(true);
    expect(tiles).toHaveLength(5);
  });

  it("drops the own picture first when the strip is full", () => {
    const { tiles, hidden } = lay(SCREENS[1]!, { ids: people(30), content: true });
    expect(hidden).toBeGreaterThan(0);
    expect(tiles.some((tile) => tile.id === "p0")).toBe(false);
  });

  it("has pages when there are more people than readable tiles, and nobody is lost", () => {
    const seen = new Set<string>();
    const first = lay(SCREENS[3]!, { ids: people(40) });
    expect(first.pages).toBe(3);
    for (let page = 0; page < first.pages; page += 1) for (const tile of lay(SCREENS[3]!, { ids: people(40), page }).tiles) seen.add(tile.id);
    expect(seen.size).toBe(40);
    // Somebody left while the last page was open.
    expect(lay(SCREENS[3]!, { ids: people(10), page: 5 }).page).toBe(0);
  });
});

describe("the order of the pictures", () => {
  const person = (id: string, speaking = false) => ({ id, isLocal: id === "me", speaking });
  it("keeps places, drops who left and adds newcomers at the end", () => {
    expect(keepOrder(["a", "me", "b"], [person("me"), person("c"), person("b")], new Map(), 9)).toEqual(["me", "b", "c"]);
  });
  it("brings a speaker from a later page to the first, in place of the quietest", () => {
    const now = ["me", "a", "b", "c", "d"].map((id) => person(id, id === "d"));
    expect(keepOrder(["me", "a", "b", "c", "d"], now, new Map([["a", 50], ["b", 10]]), 3)).toEqual(["me", "a", "d", "c", "b"]);
  });
  it("never moves the own picture or somebody else who speaks", () => {
    const now = [person("me"), person("a", true), person("b", true)];
    expect(keepOrder(["me", "a", "b"], now, new Map(), 2)).toEqual(["me", "a", "b"]);
  });
});

describe("the large picture", () => {
  it("waits before it changes", () => {
    expect(nextSpeaker(null, "a", 0, 0)).toBe("a");
    expect(nextSpeaker("a", "b", 1000, 1500)).toBe("a");
    expect(nextSpeaker("a", "b", 1000, 2300)).toBe("b");
    expect(nextSpeaker("a", null, 0, 9999)).toBe("a");
  });
});

describe("frozen video", () => {
  const layer = (change: Partial<VideoLayer> = {}): VideoLayer => ({ active: true, framesSent: 100, limitedBy: "bandwidth", ...change });
  const run = (checks: VideoLayer[][]) => checks.reduce<VideoWatch | null>((before, layers) => judgeVideo(before, layers), null)!.frozen;

  it("counts checks in which nothing went out for want of bandwidth", () => {
    expect(run([[layer()], [layer()], [layer()], [layer()]])).toBe(3);
  });
  it("starts again as soon as one picture goes out", () => {
    expect(run([[layer()], [layer()], [layer({ framesSent: 101 })]])).toBe(0);
  });
  it("leaves alone what is still, unwatched or slow for another reason", () => {
    expect(run([[layer({ limitedBy: "none" })], [layer({ limitedBy: "none" })]])).toBe(0);
    expect(run([[layer({ active: false })], [layer({ active: false })]])).toBe(0);
    expect(run([[layer({ limitedBy: "cpu" })], [layer({ limitedBy: "cpu" })]])).toBe(0);
  });
  it("sees all layers together", () => {
    expect(run([[layer(), layer({ framesSent: 5 })], [layer(), layer({ framesSent: 6 })]])).toBe(0);
  });
});

describe("one's own microphone and camera after a lost connection", () => {
  it("knows what was on, also when a host muted, and ignores the others and the clearing up", async () => {
    const { followOwnMedia } = await import("@/lib/live/own-media");
    const { RoomEvent, Track } = await import("livekit-client");
    const listeners = new Map<string, (publication: object, person: object) => void>();
    const room = { localParticipant: {}, on: (event: string, listener: never) => listeners.set(event, listener) };
    const own: { mic?: boolean; camera?: boolean } = {};
    followOwnMedia(room as never, (change) => Object.assign(own, change));
    const mic = (isMuted: boolean) => ({ source: Track.Source.Microphone, isMuted });
    listeners.get(RoomEvent.LocalTrackPublished)!(mic(false), room.localParticipant);
    listeners.get(RoomEvent.LocalTrackPublished)!({ source: Track.Source.Camera, isMuted: false }, room.localParticipant);
    listeners.get(RoomEvent.TrackMuted)!(mic(true), {});
    expect(own).toEqual({ mic: true, camera: true });
    // The room takes the tracks away when the connection is lost. That isn't the person's choice.
    expect(listeners.has(RoomEvent.LocalTrackUnpublished)).toBe(false);
    listeners.get(RoomEvent.TrackMuted)!(mic(true), room.localParticipant);
    expect(own).toEqual({ mic: false, camera: true });
  });
});
