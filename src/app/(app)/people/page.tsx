import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { getPeopleOverview, listDirectory } from "@/lib/server/people/directory";
import { listOrganizations } from "@/lib/server/people/organizations";
import { listContactFollowUps, deliverDueContactFollowUpNotifications } from "@/lib/server/people/followups";
import { identitySyncDue, syncContactIdentities } from "@/lib/server/people/identities";
import { PeopleModule, type PeopleTab } from "@/components/people/people-module";

export const metadata: Metadata = {
  title: "People",
  description: "Who they are, how you know them, and what's open between you — one relationship at a time.",
};

/**
 * People & Relationships (Phase 8). One server pass for the active tab's
 * data plus the shared filter options; identity sync runs throttled so the
 * ledger stays current with inbox/calendar/meeting sightings.
 */

const TABS: PeopleTab[] = ["overview", "directory", "organizations", "follow-ups", "duplicates"];

interface SearchParams {
  tab?: string | string[];
  q?: string | string[];
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function PeoplePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  await ensureSchedulingPreference(user.id);

  const params = await searchParams;
  const tabParam = first(params.tab);
  const tab = TABS.includes(tabParam as PeopleTab) ? (tabParam as PeopleTab) : "overview";
  const query = first(params.q) ?? "";

  // Throttled identity reconciliation from authorized sources.
  if (identitySyncDue(user.id)) {
    await syncContactIdentities(user.id, user.email).catch(() => undefined);
  }
  // Due contact follow-up reminders ride the existing notification engine.
  await deliverDueContactFollowUpNotifications(user.id).catch(() => undefined);

  const [overview, directory, organizations, followUps, tagRows] = await Promise.all([
    getPeopleOverview(user.id),
    listDirectory(user.id, { q: query || null, sort: "recent", take: 60 }),
    listOrganizations(user.id),
    listContactFollowUps(user.id),
    prisma.contactTag.findMany({
      where: { userId: user.id },
      orderBy: { label: "asc" },
      include: { _count: { select: { assignments: true } } },
    }),
  ]);

  return (
    <PeopleModule
      tab={tab}
      overview={overview}
      directory={directory}
      filterOptions={{
        organizations: organizations.map((org) => ({ id: org.id, name: org.name })),
        tags: tagRows.map((tag) => ({ id: tag.id, label: tag.label, colorToken: tag.colorToken, count: tag._count.assignments })),
        duplicateCount: overview.duplicates,
      }}
      organizations={organizations}
      followUps={followUps}
      query={query}
    />
  );
}
