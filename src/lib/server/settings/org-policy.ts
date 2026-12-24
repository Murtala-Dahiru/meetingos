import { cache } from "react";
import type { OrganizationPolicy } from "@prisma/client";
import { z } from "zod";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import type { OrgResult } from "@/lib/server/orgs/service";
import { can, getMembership, type OrgRole } from "@/lib/server/tenant";
import { DEFAULT_ORG_POLICY, parseDomains, type OrgPolicyView } from "@/lib/settings/model";
import { noTable } from "./preferences";

/**
 * Rules an organization sets for everybody in it. This is the only place they
 * are read, and each is enforced where the thing happens, on the server.
 * Communicate (ChatPolicy) and booking (BookingPolicy) keep their own rules.
 */

const view = (row: OrganizationPolicy | null): OrgPolicyView =>
  row
    ? {
        aiEnabled: row.aiEnabled,
        guestsInMeetings: row.guestsInMeetings,
        requireWaitingRoom: row.requireWaitingRoom,
        allowRecording: row.allowRecording,
        allowTranscription: row.allowTranscription,
        contactSharing: row.contactSharing,
        inviteDomains: row.inviteDomains.split(",").filter(Boolean),
      }
    : DEFAULT_ORG_POLICY;

/** The rules of an organization. No check of who asks: for enforcing, not for showing. */
export const getOrgPolicy = cache(async (organizationId: string): Promise<OrgPolicyView> =>
  view(
    await prisma.organizationPolicy.findUnique({ where: { organizationId } }).catch((error) => {
      if (noTable(error)) return null;
      throw error;
    }),
  ),
);

/** For showing: every member may know the rules, admins may change them. */
export async function readOrgPolicy(viewerId: string, organizationId: string): Promise<OrgResult<{ policy: OrgPolicyView; role: OrgRole; editable: boolean }>> {
  const membership = await getMembership(viewerId, organizationId);
  if (!membership) return { ok: false, code: "not-found", message: "Organization not found." };
  return { ok: true, data: { policy: await getOrgPolicy(organizationId), role: membership.role, editable: can(membership.role, "policy.manage") } };
}

export const orgPolicyPatch = z
  .object({
    aiEnabled: z.boolean(),
    guestsInMeetings: z.boolean(),
    requireWaitingRoom: z.boolean(),
    allowRecording: z.boolean(),
    allowTranscription: z.boolean(),
    contactSharing: z.boolean(),
    inviteDomains: z.array(z.string().max(253)).max(50),
  })
  .partial()
  .strict();

export async function saveOrgPolicy(actorId: string, organizationId: string, change: z.output<typeof orgPolicyPatch>): Promise<OrgResult<OrgPolicyView>> {
  const membership = await getMembership(actorId, organizationId);
  if (!membership) return { ok: false, code: "not-found", message: "Organization not found." };
  if (!can(membership.role, "policy.manage")) {
    await writeAudit({ userId: actorId, organizationId, action: "org.policy.update", outcome: "denied" });
    return { ok: false, code: "forbidden", message: "Only owners and admins can change the rules." };
  }
  const { inviteDomains, ...flags } = change;
  let domains: string | undefined;
  if (inviteDomains) {
    const { domains: good, wrong } = parseDomains(inviteDomains.join(" "));
    if (wrong.length > 0) return { ok: false, code: "invalid", message: `“${wrong[0]}” isn't a domain. Enter one like example.com.` };
    domains = good.join(",");
  }
  const data = { ...flags, ...(domains === undefined ? {} : { inviteDomains: domains }) };
  const row = await prisma.organizationPolicy.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
  await writeAudit({ userId: actorId, organizationId, action: "org.policy.update", targetType: "organization", targetId: organizationId, metadata: data });
  return { ok: true, data: view(row) };
}

/** Which of these organizations have AI switched off. */
export async function organizationsWithoutAi(organizationIds: string[]): Promise<Set<string>> {
  if (organizationIds.length === 0) return new Set();
  const rows = await prisma.organizationPolicy.findMany({ where: { organizationId: { in: organizationIds }, aiEnabled: false }, select: { organizationId: true } }).catch((error) => {
    if (noTable(error)) return [];
    throw error;
  });
  return new Set(rows.map((row) => row.organizationId));
}
