/** The same speeds as in globals.css, for what CSS alone can't move. */
export const MOTION = { fast: 140, base: 200, panel: 260, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" } as const;

export const calm = (): boolean => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Lets something that changed its place and size grow out of where it was. */
export function morph(element: HTMLElement, from: DOMRect | null, duration: number = MOTION.panel): void {
  if (!from || calm() || typeof element.animate !== "function") return;
  const to = element.getBoundingClientRect();
  if (!to.width || !to.height || !from.width || !from.height) return;
  element.animate(
    [
      { transformOrigin: "0 0", transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.5 },
      { transformOrigin: "0 0", transform: "none", opacity: 1 },
    ],
    { duration, easing: MOTION.easing },
  );
}
