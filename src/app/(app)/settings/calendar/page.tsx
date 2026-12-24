import type { Metadata } from "next";
import { CalendarSettings } from "@/components/settings/work";
import { ensureDefaultProfile, ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { getCalendars } from "@/lib/server/calendar/queries";
import { prisma } from "@/lib/server/db";
import { signedInUser } from "@/lib/server/settings/page";
import { getSchedule } from "@/lib/server/settings/schedule";

export const metadata: Metadata = { title: "Calendar and booking" };

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Mon to Fri", or the days one by one. */
function daysOf(rules: { weekday: number }[]): string {
  const days = [...new Set(rules.map((rule) => rule.weekday))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (days.length === 0) return "None set";
  const inRow = days.every((day, index) => index === 0 || (days[index - 1]! + 1) % 7 === day);
  return inRow && days.length > 2 ? `${DAYS[days[0]!]} to ${DAYS[days.at(-1)!]}` : days.map((day) => DAYS[day]).join(", ");
}

export default async function CalendarSettingsPage() {
  const user = await signedInUser();
  await ensureDefaultProfile(user.id);
  const [schedule, preference, { calendars }, links] = await Promise.all([
    getSchedule(user.id),
    ensureSchedulingPreference(user.id),
    getCalendars(user.id),
    prisma.meetingType.count({ where: { userId: user.id, isActive: true, archivedAt: null } }),
  ]);
  const hours = await prisma.availabilityProfile.findFirst({ where: { userId: user.id }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }], select: { rules: { select: { weekday: true } } } });
  return (
    <CalendarSettings
      schedule={schedule}
      facts={{
        hours: daysOf(hours?.rules ?? []),
        links,
        bookingPath: `/book/${preference.bookingSlug}`,
        calendars: calendars.flatMap((item) => (item.id ? [{ id: item.id, name: item.displayName, account: item.accountName, ok: item.syncStatus === "connected" }] : [])),
      }}
    />
  );
}
