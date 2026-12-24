import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * tailwind-merge must know the design system's custom type-ramp sizes;
 * otherwise `text-caption` is read as a colour and dropped next to
 * `text-muted-foreground`.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        "2xs",
        "caption",
        "body",
        "subtitle",
        "title-1",
        "title-2",
        "title-3",
        "display-sm",
        "display-md",
        "display-lg",
        "display-xl",
      ],
    },
  },
});

/** Merge conditional class names with Tailwind conflict resolution. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Derive up to two initials from a full name, e.g. "Ada Lovelace" → "AL". */
export function getInitials(name: string): string {
  // "(Northwind)" or "&" are no part of a name; keep whole characters.
  const parts = name.replace(/\([^)]*\)/g, " ").match(/[\p{L}\p{N}]\S*/gu) ?? [];
  const letters = [parts[0], parts.length > 1 ? parts[parts.length - 1] : undefined].map((part) => (part ? [...part][0] : ""));
  return letters.join("").toUpperCase() || "–";
}

/** Title-case a slug-style identifier for display, e.g. "design-review" → "Design review". */
export function humanizeSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");
}
