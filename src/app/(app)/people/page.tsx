import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { OrganizationsTab } from "@/components/people/organizations-tab";
import { PeopleDirectory } from "@/components/people/people-directory";
import { PeopleFollowUps } from "@/components/people/people-followups";
import { PeopleOverviewView } from "@/components/people/people-overview";
import { PeopleShell } from "@/components/people/people-shell";
import { directoryOptions, getPeopleOverview, listDirectory } from "@/lib/server/people/directory";
import { listFollowUps } from "@/lib/server/people/followups";
import { claimIdentitySync, syncContactIdentities } from "@/lib/server/people/identities";
import { linkByAddress } from "@/lib/server/people/links";
import { CONTACT_SORTS } from "@/lib/server/people/model";
import { listOrganizations } from "@/lib/server/people/organizations";
import { searchPeople } from "@/lib/server/people/search";
import { myOrganizations } from "@/lib/server/people/teams";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "People", description: "The people you work with, what you agreed and what is next." };

/** Each section reads only its own data. */
export default async function PeoplePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const params = await searchParams;
  const read = (key: string) => (Array.isArray(params[key]) ? params[key][0] : params[key]) ?? null;
  const page = Number.parseInt(read("page") ?? "1", 10) || 1;

  // New addresses from mail and meetings are matched after the page is sent.
  after(async () => {
    if (claimIdentitySync(user.id)) await syncContactIdentities(user.id).then(() => linkByAddress(user.id)).catch((error) => console.error("[people] identity sync failed", error));
  });

  switch (read("tab")) {
    case "directory": {
      const q = read("q")?.trim() ?? "";
      const [result, options, others] = await Promise.all([
        listDirectory(user, {
          q: read("q"),
          organizationId: read("org"),
          tagId: read("tag"),
          starred: read("starred") === "1",
          archived: read("archived") === "1",
          sort: CONTACT_SORTS.find((sort) => sort === read("sort")) ?? "recent",
          page,
        }),
        directoryOptions(user.id),
        q && page === 1 ? searchPeople(user, q, { take: 20 }).then((hits) => hits.filter((hit) => !hit.isContact)) : [],
      ]);
      return <PeopleShell tab="directory"><PeopleDirectory result={result} options={options} others={others} /></PeopleShell>;
    }
    case "organizations":
    {
      const [result, workplaces] = await Promise.all([
        listOrganizations(user.id, { q: read("q"), tagId: read("tag"), archived: read("archived") === "1", page }),
        myOrganizations(user.id),
      ]);
      return <OrganizationsTab result={result} workplaces={workplaces} />;
    }
    case "follow-ups":
      return <PeopleShell tab="follow-ups"><PeopleFollowUps {...(await listFollowUps(user.id))} /></PeopleShell>;
    case "duplicates":
      redirect("/people/duplicates");
    default:
      return <PeopleShell tab="overview"><PeopleOverviewView overview={await getPeopleOverview(user)} /></PeopleShell>;
  }
}
