import { redirect } from "next/navigation";
import type { SessionUser } from "@/lib/server/session";
import { getTenantContext, type OrgMembership, type TenantContext } from "@/lib/server/tenant";
import { canOpen, findPage } from "@/lib/settings/catalog";

/** What every settings page asks first. The rules are those of the navigation, checked again here. */

export async function context(): Promise<TenantContext> {
  return (await getTenantContext()) ?? redirect("/sign-in");
}
export const signedInUser = async (): Promise<SessionUser> => (await context()).user;

/** The organization somebody works in now. Who may not open the page is sent to the overview. */
export async function openOrganization(pageId: string): Promise<{ user: SessionUser; org: OrgMembership }> {
  const { user, organization, role } = await context();
  if (!canOpen(findPage(pageId)!, { admin: role !== "member", personal: organization.personal })) redirect("/settings");
  return { user, org: { organizationId: organization.id, name: organization.name, personal: organization.personal, role } };
}
