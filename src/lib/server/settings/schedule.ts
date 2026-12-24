import type { SchedulingPreference } from "@prisma/client";
import { z } from "zod";
import { isTimeZone } from "@/lib/calendar/tz";
import { writeAudit } from "@/lib/server/audit";
import { ensureSchedulingPreference, parseReminderMinutes } from "@/lib/server/calendar/context";
import { prisma } from "@/lib/server/db";

/** Time and calendar choices. Calendar, reminders and booking read the same row. */

const minute = z.number().int().min(0).max(1439);
export const schedulePatch = z
  .object({
    timeZone: z.string().max(64).refine(isTimeZone, "Choose a time zone."),
    defaultDurationMinutes: z.number().int().min(5).max(480),
    defaultReminders: z.array(z.number().int().min(0).max(40320)).max(5),
    followUpReminders: z.boolean(),
    quietHoursEnabled: z.boolean(),
    quietStartMinute: minute,
    quietEndMinute: minute,
    shareFreeBusy: z.boolean(),
    bookingEmails: z.boolean(),
  })
  .partial()
  .strict();
export type SchedulePatch = z.output<typeof schedulePatch>;
export type ScheduleView = Required<SchedulePatch> & { timeZoneSet: boolean };

const view = (row: SchedulingPreference): ScheduleView => ({
  timeZone: row.timeZone,
  timeZoneSet: row.timeZoneSetAt !== null,
  defaultDurationMinutes: row.defaultDurationMinutes,
  defaultReminders: parseReminderMinutes(row.defaultReminders),
  followUpReminders: row.followUpReminders,
  quietHoursEnabled: row.quietHoursEnabled,
  quietStartMinute: row.quietStartMinute,
  quietEndMinute: row.quietEndMinute,
  shareFreeBusy: row.shareFreeBusy,
  bookingEmails: row.bookingEmails,
});

export const getSchedule = async (userId: string): Promise<ScheduleView> => view(await ensureSchedulingPreference(userId));

export async function saveSchedule(userId: string, change: SchedulePatch): Promise<{ ok: true; schedule: ScheduleView } | { ok: false; message: string }> {
  const before = await ensureSchedulingPreference(userId);
  const next = { ...before, ...change };
  if (next.quietHoursEnabled && next.quietStartMinute === next.quietEndMinute) return { ok: false, message: "Quiet hours need a different start and end." };
  const { defaultReminders, ...rest } = change;
  const row = await prisma.schedulingPreference.update({
    where: { userId },
    data: { ...rest, ...(defaultReminders ? { defaultReminders: [...new Set(defaultReminders)].join(",") } : {}), ...(change.timeZone ? { timeZoneSetAt: new Date() } : {}) },
  });
  await writeAudit({ userId, action: "calendar.settings.preferences", metadata: { fields: Object.keys(change) } });
  return { ok: true, schedule: view(row) };
}

/** The zone somebody chose, or null while their device's own is used. */
export async function chosenTimeZone(userId: string): Promise<string | null> {
  const row = await prisma.schedulingPreference.findUnique({ where: { userId }, select: { timeZone: true, timeZoneSetAt: true } });
  return row?.timeZoneSetAt ? row.timeZone : null;
}
