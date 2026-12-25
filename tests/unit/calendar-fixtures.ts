import { prisma } from "@/lib/server/db";

/** People for calendar tests. Every address is reserved for testing. */
let sequence = 0;
// Test files load at the same moment, so the time alone is not unique.
const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export async function makePerson(name: string, options: { organizationId?: string; timeZone?: string; shareFreeBusy?: boolean; mail?: string } = {}) {
  sequence += 1;
  const email = options.mail ?? `${name.toLowerCase().replace(/\W+/g, "-")}-${stamp}-${sequence}@test.local`;
  const user = await prisma.user.create({
    data: {
      email,
      name,
      emailVerifiedAt: new Date(),
      memberships: {
        create: [
          { role: "owner", organization: { create: { name: "Personal Workspace", personal: true } } },
          ...(options.organizationId ? [{ role: "member", organization: { connect: { id: options.organizationId } } }] : []),
        ],
      },
      schedulingPreference: {
        create: {
          timeZone: options.timeZone ?? "UTC",
          timeZoneSetAt: new Date(),
          bookingSlug: `host-${stamp}-${sequence}`,
          shareFreeBusy: options.shareFreeBusy ?? false,
        },
      },
    },
    include: { schedulingPreference: true },
  });
  return { id: user.id, email, slug: user.schedulingPreference!.bookingSlug };
}

/** Bookable every day around the clock unless told otherwise. */
export async function makeBookable(
  userId: string,
  options: { startMinute?: number; endMinute?: number; dailyBookingLimit?: number; slotStepMinutes?: number; bufferAfterMinutes?: number; timeZone?: string } = {},
) {
  const { startMinute = 0, endMinute = 1440, ...rest } = options;
  const profile = await prisma.availabilityProfile.create({
    data: {
      userId,
      name: "Hours",
      isDefault: true,
      minimumNoticeHours: 1,
      maximumAdvanceDays: 60,
      ...rest,
      rules: { create: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute, endMinute })) },
    },
  });
  const type = await prisma.meetingType.create({
    data: { userId, slug: "call", name: "Call", durationMinutes: 60, cancelNoticeMinutes: 0, rescheduleNoticeMinutes: 0 },
  });
  return { profile, type };
}

/** An hour on a day `days` from now, in UTC. */
export function at(days: number, hour: number, minute = 0): Date {
  const day = new Date(Date.now() + days * 86_400_000);
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute));
}

export const slotAt = (start: Date, minutes = 60) => ({ slotStartUtc: start.toISOString(), slotEndUtc: new Date(start.getTime() + minutes * 60_000).toISOString() });

export const guest = (name: string) => ({ meetingTypeSlug: "call", guestName: name, guestEmail: `${name.toLowerCase()}@guest.test`, guestTimeZone: "UTC", answers: [] });
