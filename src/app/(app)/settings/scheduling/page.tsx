import type { Metadata } from "next";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { SchedulingSettingsView } from "@/components/calendar/scheduling-settings";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Scheduling — Settings",
  description: "Availability, meeting types, and your public booking page.",
};

export default async function SchedulingSettingsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");

  const preference = await ensureSchedulingPreference(user.id);
  const [profiles, meetingTypes, exceptions, memberships] = await Promise.all([
    prisma.availabilityProfile.findMany({
      where: { userId: user.id },
      include: { rules: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.meetingType.findMany({
      where: { userId: user.id },
      orderBy: { sortOrder: "asc" },
    }),
    prisma.availabilityException.findMany({
      where: { userId: user.id },
      orderBy: { startUtc: "asc" },
      take: 40,
    }),
    prisma.membership.findFirst({
      where: { userId: user.id },
      include: { organization: { select: { name: true } } },
    }),
  ]);

  return (
    <SchedulingSettingsView
      preference={{
        bookingSlug: preference.bookingSlug,
        bookingTitle: preference.bookingTitle,
        bookingHeading: preference.bookingHeading,
        bookingBio: preference.bookingBio,
        timeZone: preference.timeZone,
        showOrganization: preference.showOrganization,
      }}
      organizationName={memberships?.organization.name ?? null}
      profiles={profiles.map((profile) => ({
        id: profile.id,
        name: profile.name,
        description: profile.description,
        timeZone: profile.timeZone,
        bufferBeforeMinutes: profile.bufferBeforeMinutes,
        bufferAfterMinutes: profile.bufferAfterMinutes,
        minimumNoticeHours: profile.minimumNoticeHours,
        maximumAdvanceDays: profile.maximumAdvanceDays,
        dailyBookingLimit: profile.dailyBookingLimit,
        isDefault: profile.isDefault,
        rules: profile.rules.map((rule) => ({
          weekday: rule.weekday,
          startMinute: rule.startMinute,
          endMinute: rule.endMinute,
        })),
      }))}
      meetingTypes={meetingTypes.map((type) => ({
        id: type.id,
        name: type.name,
        slug: type.slug,
        description: type.description,
        durationMinutes: type.durationMinutes,
        location: type.location,
        videoProvider: type.videoProvider,
        availabilityProfileId: type.availabilityProfileId,
        questions: JSON.parse(type.questionsJson) as {
          id: string;
          label: string;
          required: boolean;
          kind: string;
        }[],
        confirmationMessage: type.confirmationMessage,
        cancelNoticeMinutes: type.cancelNoticeMinutes,
        rescheduleNoticeMinutes: type.rescheduleNoticeMinutes,
        isActive: type.isActive,
        sortOrder: type.sortOrder,
      }))}
      exceptions={exceptions.map((exception) => ({
        id: exception.id,
        kind: exception.kind,
        title: exception.title,
        startUtc: exception.startUtc.toISOString(),
        endUtc: exception.endUtc.toISOString(),
      }))}
    />
  );
}
