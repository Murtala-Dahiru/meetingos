import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { readBody, signedIn } from "@/lib/server/people/http";

/** Which reminders the user wants. Quiet hours are part of Scheduling. */
export async function PATCH(request: Request) {
  const { user, denied } = await signedIn("notification-preferences", 30);
  if (denied) return denied;
  const body = await readBody(request, z.object({ followUpReminders: z.boolean() }));
  if (body.denied) return body.denied;
  await ensureSchedulingPreference(user.id);
  await prisma.schedulingPreference.update({ where: { userId: user.id }, data: body.data });
  return NextResponse.json({ ok: true });
}
