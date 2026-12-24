/** How the pictures of a call share the space there is. */

export interface TileGrid {
  width: number;
  height: number;
  columns: number;
}

const WIDEST = 16 / 9;
/** Upright pictures suit a phone. On a wide screen they would cut into faces. */
const tallest = (width: number) => (width < 640 ? 3 / 4 : 1);

/** The arrangement with the largest faces: every number of columns is tried. */
export function fitTiles(count: number, width: number, height: number, gap = 8): TileGrid {
  let best: TileGrid = { width: 0, height: 0, columns: 1 };
  for (let columns = 1; columns <= Math.max(1, count); columns += 1) {
    const rows = Math.ceil(count / columns);
    const cellWidth = (width - gap * (columns - 1)) / columns;
    const cellHeight = (height - gap * (rows - 1)) / rows;
    if (cellWidth <= 0 || cellHeight <= 0) continue;
    const tileWidth = Math.min(cellWidth, cellHeight * WIDEST);
    const tileHeight = Math.min(cellHeight, tileWidth / tallest(width));
    if (tileWidth * tileHeight > best.width * best.height) best = { width: Math.floor(tileWidth), height: Math.floor(tileHeight), columns };
  }
  return best;
}

/** More faces than this are too small to read. */
export const tileLimit = (width: number): number => (width < 640 ? 6 : width < 1100 ? 12 : 16);

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Where a window of this size sits in a corner, clear of what must stay reachable. */
export function cornerPosition(corner: Corner, size: { width: number; height: number }, view: { width: number; height: number }, insets: Insets): { x: number; y: number } {
  const right = Math.max(insets.left, view.width - size.width - insets.right);
  const bottom = Math.max(insets.top, view.height - size.height - insets.bottom);
  return { x: corner.endsWith("left") ? insets.left : right, y: corner.startsWith("top") ? insets.top : bottom };
}

/** Let go while moving, it flies on a little and settles in the nearest corner. */
export function nearestCorner(at: { x: number; y: number }, speed: { x: number; y: number }, size: { width: number; height: number }, view: { width: number; height: number }): Corner {
  const x = at.x + size.width / 2 + speed.x * 160;
  const y = at.y + size.height / 2 + speed.y * 160;
  return `${y < view.height / 2 ? "top" : "bottom"}-${x < view.width / 2 ? "left" : "right"}`;
}

export function cornerByKey(corner: Corner, key: string): Corner | null {
  const [vertical, horizontal] = corner.split("-") as ["top" | "bottom", "left" | "right"];
  const next: Corner | null = key === "ArrowUp" ? `top-${horizontal}` : key === "ArrowDown" ? `bottom-${horizontal}` : key === "ArrowLeft" ? `${vertical}-left` : key === "ArrowRight" ? `${vertical}-right` : null;
  return next;
}
