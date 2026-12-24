import { formatInZone, offsetLabel } from "@/lib/calendar/tz";
import { prisma } from "@/lib/server/db";
import { mapLimited } from "@/lib/server/inbox/providers/http";
import { meetUrl } from "@/lib/server/meetings/guest-access";
import { appUrl } from "./context";
import { buildIcs, icsInputFor } from "./ics";
import { canMailFor, sendCalendarMail, type MailOutcome } from "./mail";
import { linkToken } from "./tokens";

/**
 * Invitations for events that don't live on a Google or Outlook calendar
 * (those providers invite guests themselves). Every guest gets a separate
 * message with their own reply link, so one guest can't answer for another.
 */

export type InvitationKind = "invite" | "update" | "cancel";

export function describeWhen(startUtc: Date, endUtc: Date, timeZone: string, isAllDay: boolean): string {
  const date = formatInZone(startUtc, timeZone, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  if (isAllDay) return `${date}, all day`;
  const time = (at: Date) => formatInZone(at, timeZone, { hour: "numeric", minute: "2-digit" });
  return `${date}, ${time(startUtc)} – ${time(endUtc)} (${timeZone.replace(/_/g, " ")}, ${offsetLabel(timeZone, startUtc)})`;
}

export type InvitationResult =
  | { ok: true; sent: number; failed: number; sample: number }
  | { ok: false; code: "no-account" | "no-address" | "not-found"; message: string };

/** `only` limits delivery to specific addresses, e.g. people just removed. */
export async function sendInvitations(
  userId: string,
  eventId: string,
  kind: InvitationKind,
  options: { only?: { emailAddress: string; name: string }[]; occurrenceStartUtc?: Date | null } = {},
): Promise<InvitationResult> {
  const event = await prisma.calendarEvent.findFirst({
    where: { id: eventId, ownerUserId: userId },
    include: { participants: true, exceptions: true, meetingRecord: { select: { id: true } } },
  });
  if (!event) return { ok: false, code: "not-found", message: "Event not found." };
  const guests = event.participants.filter((participant) => participant.role !== "organizer");
  const recipients = options.only
    ? options.only.map((person) => ({ ...person, id: null as string | null }))
    : guests.map(({ emailAddress, name, id }) => ({ emailAddress, name, id: id as string | null }));
  if (recipients.length === 0) return { ok: true, sent: 0, failed: 0, sample: 0 };

  if (!(await canMailFor(userId))) {
    return { ok: false, code: "no-account", message: "Connect a mailbox in Inbox to send invitations." };
  }
  if (!appUrl("/")) return { ok: false, code: "no-address", message: "The address of this app isn't configured (APP_URL)." };

  const organizer = event.participants.find((participant) => participant.role === "organizer");
  const host = organizer?.name ?? "Your host";
  const one = options.occurrenceStartUtc ?? null;
  const duration = event.endUtc.getTime() - event.startUtc.getTime();
  const when = one
    ? describeWhen(one, new Date(one.getTime() + duration), event.timeZone, event.isAllDay)
    : describeWhen(event.startUtc, event.endUtc, event.timeZone, event.isAllDay);
  // Everybody gets a link of their own, so one can be taken back without the others.
  const joinUrlOf = async (emailAddress: string) =>
    event.videoProvider === "meetingos" && event.meetingRecord && kind !== "cancel" ? meetUrl(event.meetingRecord.id, emailAddress) : event.videoUrl;
  const verb = { invite: "invited you to", update: "updated", cancel: "cancelled" }[kind];
  const label = { invite: "Invitation", update: "Updated", cancel: "Cancelled" }[kind];

  const outcomes = await mapLimited(recipients, 3, async (guest) => {
    const joinUrl = await joinUrlOf(guest.emailAddress);
    // A one-off cancellation is an EXDATE update of the series, not its end.
    const ics = buildIcs(
      icsInputFor(kind === "cancel" && !one ? { ...event, status: "cancelled" } : event, {
        method: kind === "cancel" && !one ? "CANCEL" : "REQUEST",
        url: joinUrl,
        attendee: options.only ? undefined : guest.emailAddress,
      }),
    );
    const outcome = await sendCalendarMail(userId, {
      to: guest.emailAddress,
      subject: `${label}: ${event.title}`,
      ics,
      lines: [
        `${host} ${verb} ${event.title}.`,
        "",
        `When: ${when}`,
        event.recurrenceFreq && !one ? "Repeats: see the attached calendar file" : null,
        event.location ? `Where: ${event.location}` : null,
        kind !== "cancel" && joinUrl ? `Join: ${joinUrl}` : null,
        kind !== "cancel" && event.description ? `\n${event.description.slice(0, 2000)}` : null,
        kind !== "cancel" && guest.id
          ? `\nReply here, no account needed:\n${appUrl(`/rsvp/${guest.id}?token=${linkToken("rsvp", guest.id)}`)}`
          : null,
        "",
        "Sent with MeetingOS",
      ],
    });
    // A sample mailbox reaches nobody, so the guest still counts as not invited.
    if (guest.id && kind !== "cancel" && outcome !== "sample") {
      await prisma.eventParticipant.updateMany({
        where: { id: guest.id },
        data: outcome === "sent" ? { inviteStatus: "sent", inviteSentAt: new Date() } : { inviteStatus: "failed" },
      });
    }
    return outcome;
  });
  const count = (wanted: MailOutcome) => outcomes.filter((outcome) => outcome === wanted).length;
  const [sent, sample] = [count("sent"), count("sample")];
  return { ok: true, sent, sample, failed: outcomes.length - sent - sample };
}
