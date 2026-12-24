"use client";

import { usePathname } from "next/navigation";
import { Breadcrumbs, type BreadcrumbEntry } from "@/components/ui/breadcrumbs";
import { findPage } from "@/lib/settings/catalog";
import { humanizeSlug } from "@/lib/utils";

const segmentLabels: Record<string, string> = {
  home: "Home",
  inbox: "Inbox",
  calendar: "Calendar",
  meetings: "Meetings",
  memory: "Intelligence",
  people: "People",
  settings: "Settings",
  profile: "Profile",
  appearance: "Appearance",
  notifications: "Notifications",
  organization: "Organization",
  members: "Members",
  integrations: "Integrations",
  security: "Security",
  scheduling: "Scheduling",
  import: "Import",
  join: "Join",
  org: "Organizations",
  workspace: "Organizations",
  invitations: "Invitations",
  duplicates: "Duplicates",
};

/** Record ids (cuid/uuid-like) never appear raw in the trail. */
function looksLikeId(segment: string) {
  return segment.length >= 16 && /^[a-z0-9_-]+$/i.test(segment) && /\d/.test(segment);
}

/** Breadcrumb trail derived from the current route. */
export function AppBreadcrumbs() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);

  const items: BreadcrumbEntry[] = [];
  let cumulative = "";
  segments.forEach((segment, index) => {
    cumulative += `/${segment}`;
    // /meetings/join/<id> reads "Meetings › Join"; the id is not a place.
    if (segments[0] === "meetings" && segments[1] === "join" && index === 2) return;
    // Settings are named in one place.
    let label = (segments[0] === "settings" && index === 1 ? findPage(segment)?.name : undefined) ?? segmentLabels[segment];
    let shortLabel: string | undefined;
    if (!label) {
      // A meeting id — the contextual Meeting Workspace.
      label =
        segments[0] === "meetings" && segments.length === 2
          ? "Meeting Passport"
          : segments[0] === "people" && looksLikeId(segment)
            ? segments[1] === "org" || segments[1] === "workspace"
              ? "Organization"
              : "Profile"
            : looksLikeId(segment)
              ? "Details"
              : humanizeSlug(segment);
      if (segments[0] === "meetings" && segments.length === 2) shortLabel = "Meeting";
    }
    items.push({ label, href: cumulative === "/people/org" || cumulative === "/people/workspace" ? "/people?tab=organizations" : cumulative, shortLabel });
  });

  // Top-level pages carry their own title; the trail only helps on deeper pages.
  if (items.length < 2) return null;

  return <Breadcrumbs items={items} />;
}
