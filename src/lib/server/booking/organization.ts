import type { BookingPolicy } from "@prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { can, getMembership, listMemberships } from "@/lib/server/tenant";
import { linkStatus, type LinkStatus } from "./links";

/**
 * Booking links that belong to an organization, and the rules it sets for them.
 *
 * Such a link has one host, whose calendar and hours it uses. Its bookings and
 * meetings belong to the organization, so its admins can administer them like
 * any other meeting there. Admins see and switch off these links; guests'
 * details stay with the host. Personal links aren't touched by any of this.
 */

export type PolicyInput = Pick<BookingPolicy, "minimumNoticeHours" | "maximumAdvanceDays" | "requireWaitingRoom"> & { createLinks: "everyone" | "admins" };
const DEFAULTS: PolicyInput = { createLinks: "admins", minimumNoticeHours: null, maximumAdvanceDays: null, requireWaitingRoom: false };

/** May this person put a link of this organization online? */
export async function mayPublishFor(userId: string, organizationId: string): Promise<boolean> {
  const membership = await getMembership(userId, organizationId);
  if (!membership || membership.personal) return false;
  if (can(membership.role, "meetings.administer")) return true;
  const policy = await prisma.bookingPolicy.findUnique({ where: { organizationId }, select: { createLinks: true } });
  return (policy ?? DEFAULTS).createLinks === "everyone";
}

export interface OrganizationLink {
  id: string;
  name: string;
  hostName: string;
  path: string;
  status: LinkStatus;
  /** The host left, so the link takes no bookings. */
  hostLeft: boolean;
  upcoming: number;
}

export interface OrganizationBooking {
  id: string;
  name: string;
  mayPublish: boolean;
  /** Owners and admins: they set the rules and see every link of the organization. */
  manages: boolean;
  policy: PolicyInput;
  links: OrganizationLink[];
}

export async function getOrganizationBooking(userId: string): Promise<OrganizationBooking[]> {
  const memberships = (await listMemberships(userId)).filter((item) => !item.personal);
  if (memberships.length === 0) return [];
  const ids = memberships.map((item) => item.organizationId);
  const managed = memberships.filter((item) => can(item.role, "meetings.administer")).map((item) => item.organizationId);
  const [policies, links] = await Promise.all([
    prisma.bookingPolicy.findMany({ where: { organizationId: { in: ids } } }),
    managed.length
      ? prisma.meetingType.findMany({
          where: { organizationId: { in: managed }, archivedAt: null },
          orderBy: { name: "asc" },
          take: 200,
          include: {
            user: { select: { name: true, schedulingPreference: { select: { bookingSlug: true } }, memberships: { where: { organizationId: { in: managed } }, select: { organizationId: true } } } },
            _count: { select: { bookings: { where: { status: { in: ["pending", "confirmed"] }, eventStartUtc: { gt: new Date() } } } } },
          },
        })
      : [],
  ]);
  return memberships.map((item) => {
    const stored = policies.find((policy) => policy.organizationId === item.organizationId) ?? DEFAULTS;
    const manages = managed.includes(item.organizationId);
    return {
      id: item.organizationId,
      name: item.name,
      manages,
      mayPublish: manages || stored.createLinks === "everyone",
      policy: { createLinks: stored.createLinks === "everyone" ? "everyone" : "admins", minimumNoticeHours: stored.minimumNoticeHours, maximumAdvanceDays: stored.maximumAdvanceDays, requireWaitingRoom: stored.requireWaitingRoom },
      links: links
        .filter((link) => link.organizationId === item.organizationId)
        .map((link) => ({
          id: link.id,
          name: link.name,
          hostName: link.user.name,
          path: `/book/${link.user.schedulingPreference?.bookingSlug ?? ""}/${link.slug}`,
          status: linkStatus(link),
          hostLeft: !link.user.memberships.some((seat) => seat.organizationId === item.organizationId),
          upcoming: link._count.bookings,
        })),
    };
  });
}

type Outcome = { ok: true } | { ok: false; message: string };
const NOT_ALLOWED: Outcome = { ok: false, message: "Only owners and admins can change this." };

async function manages(userId: string, organizationId: string): Promise<boolean> {
  const membership = await getMembership(userId, organizationId);
  return membership !== null && !membership.personal && can(membership.role, "meetings.administer");
}

export async function saveBookingPolicy(userId: string, organizationId: string, input: PolicyInput): Promise<Outcome> {
  if (!(await manages(userId, organizationId))) return NOT_ALLOWED;
  await prisma.bookingPolicy.upsert({ where: { organizationId }, create: { organizationId, ...input }, update: input });
  await writeAudit({ userId, action: "calendar.booking.policy", targetType: "organization", targetId: organizationId, metadata: { ...input } });
  return { ok: true };
}

/** An admin pauses or resumes a link of the organization, whoever hosts it. */
export async function setOrganizationLinkActive(userId: string, linkId: string, active: boolean): Promise<Outcome> {
  const link = await prisma.meetingType.findUnique({ where: { id: linkId }, select: { id: true, organizationId: true, archivedAt: true, expiresAt: true } });
  if (!link?.organizationId || !(await manages(userId, link.organizationId))) return NOT_ALLOWED;
  if (link.archivedAt) return { ok: false, message: "The host archived this link." };
  if (active && link.expiresAt && link.expiresAt <= new Date()) return { ok: false, message: "This link has expired. Its host can choose a later end date." };
  await prisma.meetingType.update({ where: { id: link.id }, data: { isActive: active } });
  await writeAudit({ userId, action: "calendar.settings.link-state", targetId: link.id, metadata: { state: active ? "live" : "paused", by: "org-admin" } });
  return { ok: true };
}
