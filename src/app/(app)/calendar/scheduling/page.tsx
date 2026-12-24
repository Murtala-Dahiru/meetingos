import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SchedulingSettings } from "@/components/scheduling/scheduling-settings";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { VIDEO_PROVIDER_LABELS } from "@/lib/calendar/model";
import { getInsights, listBookings } from "@/lib/server/booking/host";
import { getOrganizationBooking } from "@/lib/server/booking/organization";
import { linkStatus } from "@/lib/server/booking/links";
import { providesVideo, questionsOf } from "@/lib/server/booking/service";
import { ensureDefaultProfile, ensureSchedulingPreference, parseReminderMinutes } from "@/lib/server/calendar/context";
import { getCalendars } from "@/lib/server/calendar/queries";
import { photosOf } from "@/lib/server/communicate/photos";
import { mailServiceReady } from "@/lib/server/mail/service";
import { getZoomView } from "@/lib/server/conferencing/connections";
import { decryptSecret } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = {
  title: "Scheduling",
  description: "Your bookings, booking links, hours and connections.",
};

/** The address people will open: configured, or the one this was opened at. */
async function siteOrigin(): Promise<string> {
  if (process.env.APP_URL) return new URL(process.env.APP_URL).origin;
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host") ?? "localhost";
  return `${list.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}`;
}

export default async function SchedulingSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  await ensureDefaultProfile(user.id);
  const [preference, hours, types, timeOff, membership, { calendars, accounts }, origin, query, bookings, zoom, organizations, photos] = await Promise.all([
    ensureSchedulingPreference(user.id),
    prisma.availabilityProfile.findMany({
      where: { userId: user.id },
      include: { rules: { orderBy: [{ weekday: "asc" }, { startMinute: "asc" }] } },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    }),
    prisma.meetingType.findMany({ where: { userId: user.id }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    prisma.availabilityException.findMany({ where: { userId: user.id, endUtc: { gt: new Date() } }, orderBy: { startUtc: "asc" }, take: 100 }),
    prisma.membership.findFirst({ where: { userId: user.id, organization: { personal: false } }, orderBy: { createdAt: "asc" }, include: { organization: { select: { name: true } } } }),
    getCalendars(user.id),
    siteOrigin(),
    searchParams,
    listBookings(user.id),
    getZoomView(user.id),
    getOrganizationBooking(user.id),
    photosOf([user.id]),
  ]);
  const insights = await getInsights(user.id, preference.timeZone);
  const text = (value: string | string[] | undefined) => (typeof value === "string" ? value : null);

  const writable = calendars.flatMap((item) => (item.id && item.isWritable ? [{ id: item.id, label: `${item.displayName} (${item.accountName})`, provider: item.accountProvider }] : []));
  const target = writable.find((item) => item.id === preference.defaultCalendarId);
  const video = (["none", "meetingos", "zoom", "google-meet", "teams"] as const)
    .filter((value) => value === "none" || providesVideo(value, target?.provider ?? null, zoom.status === "connected"))
    .map((value) => ({ value, label: VIDEO_PROVIDER_LABELS[value] }));

  return (
    <PageContainer>
      <PageHeader title="Scheduling" description="People book time with you here, and it lands in your calendar." />
      <SchedulingSettings
        open={{ tab: text(query.tab), booking: text(query.booking), intent: text(query.do), zoom: text(query.zoom) }}
        data={{
          userName: user.name,
          origin,
          bookings,
          insights,
          zoom,
          accounts: accounts.map(({ id, provider, emailAddress, status, lastSyncError }) => ({ id, provider, emailAddress, status, lastSyncError })),
          organizationName: membership?.organization.name ?? null,
          organizations,
          photo: photos.get(user.id) ?? null,
          mailService: mailServiceReady(),
          bookingPage: {
            bookingSlug: preference.bookingSlug,
            bookingTitle: preference.bookingTitle === user.name ? "" : preference.bookingTitle,
            bookingHeading: preference.bookingHeading,
            bookingBio: preference.bookingBio,
            bookingAvatarUrl: preference.bookingAvatarUrl ?? "",
            showOrganization: preference.showOrganization,
            bookingUsePhoto: preference.bookingUsePhoto,
          },
          preferences: {
            timeZone: preference.timeZone,
            timeZoneSet: preference.timeZoneSetAt !== null,
            defaultDurationMinutes: preference.defaultDurationMinutes,
            defaultReminders: parseReminderMinutes(preference.defaultReminders),
            defaultCalendarId: target?.id ?? null,
            quietHoursEnabled: preference.quietHoursEnabled,
            quietStartMinute: preference.quietStartMinute,
            quietEndMinute: preference.quietEndMinute,
            shareFreeBusy: preference.shareFreeBusy,
            bookingEmails: preference.bookingEmails,
          },
          hours: hours.map((item) => ({
            id: item.id,
            name: item.name,
            description: item.description,
            timeZone: item.timeZone,
            bufferBeforeMinutes: item.bufferBeforeMinutes,
            bufferAfterMinutes: item.bufferAfterMinutes,
            minimumNoticeHours: item.minimumNoticeHours,
            maximumAdvanceDays: item.maximumAdvanceDays,
            dailyBookingLimit: item.dailyBookingLimit,
            slotStepMinutes: item.slotStepMinutes,
            preferredStartMinute: item.preferredStartMinute,
            preferredEndMinute: item.preferredEndMinute,
            isDefault: item.isDefault,
            rules: item.rules.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute })),
          })),
          types: types.map((type) => ({
            id: type.id,
            name: type.name,
            slug: type.slug,
            description: type.description,
            durationMinutes: type.durationMinutes,
            location: type.location,
            videoProvider: type.videoProvider,
            colorToken: type.colorToken,
            availabilityProfileId: type.availabilityProfileId,
            questions: questionsOf(type),
            confirmationMessage: type.confirmationMessage,
            cancelNoticeMinutes: type.cancelNoticeMinutes,
            rescheduleNoticeMinutes: type.rescheduleNoticeMinutes,
            isActive: type.isActive,
            sortOrder: type.sortOrder,
            status: linkStatus(type),
            visibility: type.visibility,
            accessCode: type.accessCodeCipher ? (decryptSecret(type.accessCodeCipher) ?? "") : "",
            requiresApproval: type.requiresApproval,
            expiresAt: type.expiresAt?.toISOString() ?? null,
            bufferBeforeMinutes: type.bufferBeforeMinutes,
            bufferAfterMinutes: type.bufferAfterMinutes,
            minimumNoticeHours: type.minimumNoticeHours,
            maximumAdvanceDays: type.maximumAdvanceDays,
            dailyBookingLimit: type.dailyBookingLimit,
            weeklyBookingLimit: type.weeklyBookingLimit,
            guestReminders: parseReminderMinutes(type.guestReminders),
            followUpMessage: type.followUpMessage,
            waitingRoom: type.waitingRoom,
            guestCanReschedule: type.guestCanReschedule,
            guestCanCancel: type.guestCanCancel,
            organizationId: type.organizationId,
          })),
          timeOff: timeOff.map((item) => ({ id: item.id, kind: item.kind, title: item.title, startUtc: item.startUtc.toISOString(), endUtc: item.endUtc.toISOString() })),
          calendars: writable.map(({ id, label }) => ({ id, label })),
          video,
        }}
      />
    </PageContainer>
  );
}
