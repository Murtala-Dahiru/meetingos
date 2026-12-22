"use client";

import { usePathname } from "next/navigation";
import { Breadcrumbs, type BreadcrumbEntry } from "@/components/ui/breadcrumbs";
import { routes } from "@/lib/routes";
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
};

/** Breadcrumb trail derived from the current route. */
export function AppBreadcrumbs() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);

  const items: BreadcrumbEntry[] = [];
  let cumulative = "";
  segments.forEach((segment) => {
    cumulative += `/${segment}`;
    let label = segmentLabels[segment];
    let shortLabel: string | undefined;
    if (!label) {
      // A meeting id — the contextual Meeting Workspace.
      label =
        segments[0] === "meetings" && segments.length === 2
          ? "Meeting workspace"
          : humanizeSlug(segment);
      if (segments[0] === "meetings" && segments.length === 2) shortLabel = "Meeting";
    }
    items.push({ label, href: cumulative, shortLabel });
  });

  if (items.length === 0) items.push({ label: "Home", href: routes.app.home });

  return <Breadcrumbs items={items} />;
}
