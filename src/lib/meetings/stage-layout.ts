import { fitTiles, tileLimit } from "@/lib/communicate/call-layout";

/**
 * Where everything goes in a live meeting. One function decides it for every
 * size of screen and every number of people, and gives each picture a place
 * of its own. Changing the view moves pictures; it never replaces them, so
 * nobody's video stops.
 */

export type StageView = "gallery" | "speaker";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type TileRole =
  /** One of equals. */
  | "grid"
  /** The large one. */
  | "main"
  /** Beside or below the large one. */
  | "strip"
  /** The own picture, small, over the other person's. */
  | "self";

export interface StageTile extends Box {
  id: string;
  role: TileRole;
}

export interface StageInput {
  width: number;
  height: number;
  /** Everyone whose picture may be shown, in the order they should keep. */
  ids: string[];
  self: string | null;
  /** Pinned, or whoever speaks. Only looked at when one picture is large. */
  main: string | null;
  view: StageView;
  /** Something is presented: it gets the room, people move aside. */
  content: boolean;
  page?: number;
}

export interface StageLayout {
  /** The place of what is presented. */
  content: Box | null;
  tiles: StageTile[];
  pages: number;
  page: number;
  /** People without a tile on this page. */
  hidden: number;
}

const GAP = 8;
const WIDE = 16 / 9;

const place = (id: string, role: TileRole, box: Box): StageTile => ({ id, role, x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) });

/** The largest box of this shape in the middle of the space. */
function centred(area: Box, ratio: number): Box {
  const width = Math.min(area.width, area.height * ratio);
  const height = width / ratio;
  return { x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2, width, height };
}

/** The own picture beside one other person: large enough to check it, small enough not to cover them. */
function corner(width: number, height: number): Box {
  const upright = height > width;
  const w = upright ? Math.min(116, width * 0.3) : Math.min(260, Math.max(140, width * 0.2));
  const h = upright ? w * 1.36 : w / WIDE;
  return { x: width - w - 12, y: height - h - 12, width: w, height: h };
}

/** Splits the space into the large part and a strip for faces. */
function withStrip(width: number, height: number, count: number): { large: Box; slots: Box[] } {
  const whole = { x: 0, y: 0, width, height };
  if (count === 0) return { large: whole, slots: [] };
  // Beside it when there is width to spare; that keeps a shared screen large.
  const beside = width >= 760 && width / height > 1.15;
  if (beside) {
    const w = Math.round(Math.min(264, Math.max(152, width * 0.17)));
    const h = w / WIDE;
    const fits = Math.max(1, Math.floor((height + GAP) / (h + GAP)));
    const shown = Math.min(count, fits);
    const top = (height - (shown * h + (shown - 1) * GAP)) / 2;
    return {
      large: { x: 0, y: 0, width: width - w - GAP, height },
      slots: Array.from({ length: shown }, (_, index) => ({ x: width - w, y: top + index * (h + GAP), width: w, height: h })),
    };
  }
  const h = Math.round(Math.min(132, Math.max(72, height * 0.17)));
  // Upright phones show more faces with squarer tiles.
  const w = h * (width < 640 ? 1.15 : WIDE);
  const fits = Math.max(1, Math.floor((width + GAP) / (w + GAP)));
  const shown = Math.min(count, fits);
  const left = (width - (shown * w + (shown - 1) * GAP)) / 2;
  return {
    large: { x: 0, y: 0, width, height: height - h - GAP },
    slots: Array.from({ length: shown }, (_, index) => ({ x: left + index * (w + GAP), y: height - h, width: w, height: h })),
  };
}

export function layoutStage({ width, height, ids, self, main, view, content, page = 0 }: StageInput): StageLayout {
  const none: StageLayout = { content: null, tiles: [], pages: 1, page: 0, hidden: 0 };
  if (width <= 0 || height <= 0) return none;

  if (content || (view === "speaker" && ids.length > 2 && main !== null && ids.includes(main))) {
    const big = content ? null : main;
    const rest = ids.filter((id) => id !== big);
    const { large, slots } = withStrip(width, height, rest.length);
    // The own picture is the least important one when room runs out.
    const order = rest.length > slots.length && self ? [...rest.filter((id) => id !== self), ...rest.filter((id) => id === self)] : rest;
    const kept = new Set(order.slice(0, slots.length));
    const strip = rest.filter((id) => kept.has(id)).map((id, index) => place(id, "strip", slots[index]!));
    return { content: content ? large : null, tiles: [...(big ? [place(big, "main", large)] : []), ...strip], pages: 1, page: 0, hidden: rest.length - strip.length };
  }

  const whole = { x: 0, y: 0, width, height };
  if (ids.length === 0) return none;
  if (ids.length === 1) {
    // Alone the own picture needn't fill a large screen.
    const box = width < 640 ? whole : centred({ x: width * 0.08, y: height * 0.04, width: width * 0.84, height: height * 0.92 }, WIDE);
    return { ...none, tiles: [place(ids[0]!, "main", box)] };
  }
  if (ids.length === 2 && self && ids.includes(self)) {
    const other = ids.find((id) => id !== self)!;
    return { ...none, tiles: [place(other, "main", whole), place(self, "self", corner(width, height))] };
  }

  const limit = tileLimit(width);
  const pages = Math.ceil(ids.length / limit);
  const at = Math.min(Math.max(0, page), pages - 1);
  const shown = ids.slice(at * limit, (at + 1) * limit);
  // Every page has tiles of the same size, so turning the page is calm.
  const count = pages > 1 ? limit : shown.length;
  const tile = fitTiles(count, width, height, GAP);
  const rows = Math.ceil(shown.length / tile.columns);
  const top = (height - (rows * tile.height + (rows - 1) * GAP)) / 2;
  return {
    content: null,
    pages,
    page: at,
    hidden: ids.length - shown.length,
    tiles: shown.map((id, index) => {
      const row = Math.floor(index / tile.columns);
      const inRow = Math.min(tile.columns, shown.length - row * tile.columns);
      const left = (width - (inRow * tile.width + (inRow - 1) * GAP)) / 2;
      return place(id, "grid", { x: left + (index - row * tile.columns) * (tile.width + GAP), y: top + row * (tile.height + GAP), width: tile.width, height: tile.height });
    }),
  };
}

/**
 * Keeps everyone in their place and only moves who has to move: newcomers go
 * to the end, and somebody who speaks on a later page changes places with
 * the one on the first page who has been quiet for longest.
 */
export function keepOrder(before: string[], now: { id: string; isLocal: boolean; speaking: boolean }[], spokeAt: ReadonlyMap<string, number>, firstPage: number): string[] {
  const here = new Set(now.map((person) => person.id));
  const known = before.filter((id) => here.has(id));
  const order = [...known, ...now.map((person) => person.id).filter((id) => !known.includes(id))];
  const local = now.find((person) => person.isLocal)?.id;
  for (const person of now) {
    const at = order.indexOf(person.id);
    if (!person.speaking || at < firstPage) continue;
    let quietest = -1;
    for (let index = 0; index < Math.min(firstPage, order.length); index += 1) {
      const id = order[index]!;
      if (id === local || now.find((other) => other.id === id)?.speaking) continue;
      if (quietest < 0 || (spokeAt.get(id) ?? 0) < (spokeAt.get(order[quietest]!) ?? 0)) quietest = index;
    }
    if (quietest < 0) continue;
    [order[quietest], order[at]] = [order[at]!, order[quietest]!];
  }
  return order;
}

/** Changes the large picture only after somebody has really taken over, not at every cough. */
export function nextSpeaker(current: string | null, candidate: string | null, since: number, now: number, holdMs = 1200): string | null {
  if (!candidate || candidate === current) return current;
  return current === null || now - since >= holdMs ? candidate : current;
}
