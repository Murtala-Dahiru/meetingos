import type { HoursRule } from "@/lib/calendar/hours";
import type { BookingInsights, BookingLists } from "@/lib/server/booking/host";
import type { OrganizationBooking } from "@/lib/server/booking/organization";
import type { LinkStatus } from "@/lib/server/booking/links";
import type { ZoomView } from "@/lib/server/conferencing/connections";
import type { BookingQuestion } from "@/lib/server/booking/service";

export interface HoursView {
  id: string;
  name: string;
  description: string;
  timeZone: string | null;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minimumNoticeHours: number;
  maximumAdvanceDays: number;
  dailyBookingLimit: number | null;
  slotStepMinutes: number;
  preferredStartMinute: number | null;
  preferredEndMinute: number | null;
  isDefault: boolean;
  rules: HoursRule[];
}

export interface MeetingTypeView {
  id: string;
  name: string;
  slug: string;
  description: string;
  durationMinutes: number;
  location: string;
  videoProvider: string;
  colorToken: string;
  availabilityProfileId: string | null;
  questions: BookingQuestion[];
  confirmationMessage: string;
  cancelNoticeMinutes: number;
  rescheduleNoticeMinutes: number;
  isActive: boolean;
  sortOrder: number;
  status: LinkStatus;
  visibility: string;
  accessCode: string;
  requiresApproval: boolean;
  expiresAt: string | null;
  /** Null: the chosen hours decide. */
  bufferBeforeMinutes: number | null;
  bufferAfterMinutes: number | null;
  minimumNoticeHours: number | null;
  maximumAdvanceDays: number | null;
  dailyBookingLimit: number | null;
  weeklyBookingLimit: number | null;
  /** Minutes before the start. */
  guestReminders: number[];
  followUpMessage: string;
  waitingRoom: boolean;
  guestCanReschedule: boolean;
  guestCanCancel: boolean;
  /** Null: the host's own link. */
  organizationId: string | null;
}

export interface TimeOffView {
  id: string;
  kind: string;
  title: string;
  startUtc: string;
  endUtc: string;
}

export interface BookingPageView {
  bookingSlug: string;
  bookingTitle: string;
  bookingHeading: string;
  bookingBio: string;
  bookingAvatarUrl: string;
  showOrganization: boolean;
  bookingUsePhoto: boolean;
}

export interface PreferencesView {
  timeZone: string;
  /** False until the host or their device has set a zone. */
  timeZoneSet: boolean;
  defaultDurationMinutes: number;
  defaultReminders: number[];
  defaultCalendarId: string | null;
  quietHoursEnabled: boolean;
  quietStartMinute: number;
  quietEndMinute: number;
  shareFreeBusy: boolean;
  bookingEmails: boolean;
}

export interface SchedulingData {
  userName: string;
  origin: string;
  bookings: BookingLists;
  insights: BookingInsights;
  zoom: ZoomView;
  accounts: { id: string; provider: string; emailAddress: string; status: string; lastSyncError: string | null }[];
  organizationName: string | null;
  organizations: OrganizationBooking[];
  /** The host's own profile picture, if they have one. */
  photo: string | null;
  /** The app can send mail of its own. */
  mailService: boolean;
  bookingPage: BookingPageView;
  preferences: PreferencesView;
  hours: HoursView[];
  types: MeetingTypeView[];
  timeOff: TimeOffView[];
  calendars: { id: string; label: string }[];
  /** Video choices that lead to a real join link with today's setup. */
  video: { value: string; label: string }[];
}

export const toTime = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
export const fromTime = (value: string) => {
  const [hour = 0, minute = 0] = value.split(":").map(Number);
  return hour * 60 + minute;
};
