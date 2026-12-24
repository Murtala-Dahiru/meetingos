import { after, NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { recordEvent } from "@/lib/server/inbox/providers/watch";
import { syncCalendarAccount } from "@/lib/server/calendar/sync";
import { isGenuineNotification } from "@/lib/server/calendar/watch";

export const maxDuration = 60;

/** Google Calendar push channel. Answers the same for known and unknown channels. */
export async function POST(request: Request) {
  const done = new NextResponse(null, { status: 204 });
  const channel = request.headers.get("x-goog-channel-id");
  if (!channel || channel.length > 100) return done;
  const calendar = await prisma.calendar.findFirst({ where: { watchId: channel }, include: { account: true } });
  if (!calendar || calendar.account.provider !== "google") return done;
  if (!isGenuineNotification(calendar, request.headers.get("x-goog-channel-token"))) return done;
  if (request.headers.get("x-goog-resource-state") === "sync") return done; // channel opened
  const number = request.headers.get("x-goog-message-number") ?? "";
  if (!(await recordEvent("google-calendar", `${channel}:${number}`, null))) return done;
  after(() => syncCalendarAccount(calendar.account.userId, calendar.account.id));
  return done;
}
