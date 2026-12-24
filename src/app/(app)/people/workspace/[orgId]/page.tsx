import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { WorkspaceDirectory } from "@/components/people/workspace-directory";
import { listSharedContacts } from "@/lib/server/people/shares";
import { getOrgDirectory } from "@/lib/server/people/teams";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Organization" };

/** An organization on MeetingOS: its people, its teams and the contacts its members share. */
export default async function WorkspacePage({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const [{ orgId }, query] = await Promise.all([params, searchParams]);
  const read = (key: string) => (Array.isArray(query[key]) ? query[key][0] : query[key]) ?? null;
  const page = Number.parseInt(read("page") ?? "1", 10) || 1;
  const view = read("view") === "teams" ? "teams" : read("view") === "contacts" ? "contacts" : "people";
  const [directory, shared] = await Promise.all([
    getOrgDirectory(user.id, orgId, view === "people" ? { q: read("q"), teamId: read("team"), role: read("role"), page } : {}),
    view === "contacts" ? listSharedContacts(user.id, { organizationId: orgId, q: read("q"), page }) : null,
  ]);
  if (!directory) notFound();
  return <WorkspaceDirectory directory={directory} shared={shared} view={view} me={user.id} />;
}
