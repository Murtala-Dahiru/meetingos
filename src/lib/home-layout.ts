/**
 * Home personalization, kept with the account. What needs the user, the next meeting
 * and today's schedule are not in here: they always show.
 */
export interface HomeLayout {
  /** Section ids in display order; hidden sections keep their position. */
  order: HomeSectionId[];
  hidden: HomeSectionId[];
  /** What the list at the top opens with: what presses now, or every open commitment. */
  needsYou: "now" | "open";
  density: "comfortable" | "compact";
  /** Open Home directly into focus on the first commitment. */
  defaultView: "overview" | "focus";
}

export type HomeSectionId = "summary" | "messages" | "insights" | "people" | "outcomes" | "organization";

/** Sections can trade places with the others of their area. */
export const HOME_SECTIONS: { id: HomeSectionId; label: string; area: "top" | "side" | "below" }[] = [
  { id: "summary", label: "Summary of the day", area: "top" },
  { id: "messages", label: "Messages", area: "side" },
  { id: "insights", label: "Worth knowing", area: "side" },
  { id: "people", label: "People", area: "below" },
  { id: "outcomes", label: "Recent outcomes", area: "below" },
  { id: "organization", label: "Your organization", area: "below" },
];

export const defaultHomeLayout: HomeLayout = {
  order: HOME_SECTIONS.map((section) => section.id),
  hidden: [],
  needsYou: "now",
  density: "comfortable",
  defaultView: "overview",
};

/** Reads a stored layout, also one from an earlier version of Home. */
export function readHomeLayout(stored: unknown): HomeLayout {
  const from = (typeof stored === "object" && stored !== null ? stored : {}) as Record<string, unknown>;
  const known = (value: unknown): HomeSectionId[] => {
    const ids = Array.isArray(value) ? value.map((id) => (id === "briefing" ? "summary" : id)) : [];
    return [...new Set(ids)].filter((id): id is HomeSectionId => HOME_SECTIONS.some((section) => section.id === id));
  };
  const order = known(from.order);
  return {
    order: [...order, ...defaultHomeLayout.order.filter((id) => !order.includes(id))],
    hidden: known(from.hidden),
    needsYou: from.needsYou === "open" ? "open" : "now",
    density: from.density === "compact" ? "compact" : "comfortable",
    defaultView: from.defaultView === "focus" ? "focus" : "overview",
  };
}
