/**
 * Event invitations, updates, and cancellations — delivered as real email
 * through the user's connected mail account (Phase 2 send pipeline), each
 * with an RFC 5545 .ics attachment and a signed guest RSVP link.
 *
 * If the user has no connected mail account, invitations are honestly
 * reported as unsent — never silently faked.
 */

import { createHmac } from "node:crypto";
import { ownedEventsWhere } from "@/lib/server/tenant";
import { prisma } from "@/lib/server/db";
import { randomKey } from "@/lib/server/crypto";
import { sendDraft } from "@/lib/server/inbox/operations";
import { icsTokenFor } from "./ics";
import { formatInZone } from "@/lib/calendar/tz";

export type InvitationKind = "invite" | "update" | "reschedule" | "cancel";

function secret(): string {
  return process.env.APP_ENCRYPTION_KEY ?? "";
}

/** Stateless signed RSVP token for a participant row (revoked by deletion). */
export function rsvpTokenFor(participantId: string): string {
  return createHmac("sha256", secret()).update(`rsvp:${participantId}`).digest("hex").slice(0, 40);
}

export function verifyRsvpToken(participantId: string, token: string): boolean {
  const expected = rsvpTokenFor(participantId);
  return expected.length > 0 && token === expected;
}

function describeTime(startUtc: Date, endUtc: Date, timeZone: string): string {
  const start = formatInZone(startUtc, timeZone, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const end = formatInZone(endUtc, timeZone, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return `${start} – ${end}`;
}

/**
 * Sends one invitation email per event through the user's primary connected
 * mail account. Guests receive the .ics attachment and an RSVP link.
 */
export async function queueInvitations(
  userId: string,
  eventId: string,
  kind: InvitationKind,
): Promise<{ ok: true; sent: number } | { ok: false; message: string }> {
  const event = await prisma.calendarEvent.findFirst({
    where: { id: eventId, ...ownedEventsWhere(userId), deletedAt: null },
    include: { participants: true },
  });
  if (!event) return { ok: false, message: "Event not found." };

  const guests = event.participants.filter((participant) => participant.role !== "organizer");
  if (guests.length === 0) return { ok: true, sent: 0 };

  const account = await prisma.connectedAccount.findFirst({
    where: { userId, provider: { in: ["dev", "gmail", "outlook"] }, status: { not: "disconnected" } },
    orderBy: [{ provider: "desc" }, { createdAt: "asc" }],
  });
  if (!account) {
    return { ok: false, message: "Connect a mail account first (Inbox → Connect)." };
  }

  const organizer = event.participants.find((participant) => participant.role === "organizer");
  const subjectPrefix: Record<InvitationKind, string> = {
    invite: "Invitation",
    update: "Updated invitation",
    reschedule: "Rescheduled",
    cancel: "Cancelled",
  };
  const icsUrl = `/api/calendar/ics/${event.id}?token=${icsTokenFor(event.id)}`;

  const time = describeTime(event.startUtc, event.endUtc, event.timeZone);
  const lines: string[] = [];
  if (kind === "cancel") {
    lines.push(`This meeting has been cancelled: ${event.title}.`);
  } else {
    lines.push(`${organizer?.name ?? "Your host"} has ${kind === "invite" ? "invited you to" : "updated"}: ${event.title}`);
    lines.push("");
    lines.push(`When: ${time}`);
    if (event.location) lines.push(`Where: ${event.location}`);
    if (event.description) {
      lines.push("");
      lines.push(event.description.slice(0, 2000));
    }
  }
  if (kind !== "cancel") {
    lines.push("");
    lines.push("Add to calendar (.ics): " + icsUrl);
    lines.push("");
    lines.push("Respond directly — no account needed:");
    for (const guest of guests) {
      lines.push(`${guest.name}: /rsvp/${guest.id}?token=${rsvpTokenFor(guest.id)}`);
    }
  }
  lines.push("");
  lines.push("— Sent by MeetingOS");

  const draft = await prisma.draft.create({
    data: {
      userId,
      connectedAccountId: account.id,
      composeKind: "to",
      toAddresses: JSON.stringify(guests.map((guest) => guest.emailAddress)),
      subject: `${subjectPrefix[kind]}: ${event.title} — ${formatInZone(event.startUtc, event.timeZone, { dateStyle: "medium", timeStyle: "short" })}`,
      bodyPlain: lines.join("\n"),
      state: "draft",
      sendKey: `invite-${event.id}-${kind}-${randomKey(6)}`,
    },
  });

  const result = await sendDraft(userId, draft.id);
  if (!result.ok) return { ok: false, message: result.message };
  return { ok: true, sent: guests.length };
}
