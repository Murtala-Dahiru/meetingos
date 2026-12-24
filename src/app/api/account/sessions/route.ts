import { NextResponse } from "next/server";
import { z } from "zod";
import { readBody, signedIn } from "@/lib/server/people/http";
import { answer } from "@/lib/server/settings/http";
import { endOtherSessions, endSession, listSessions, securityHistory } from "@/lib/server/settings/security";

const schema = z.union([z.object({ id: z.string().uuid() }).strict(), z.object({ others: z.literal(true) }).strict()]);

export async function GET() {
  const { user, denied } = await signedIn("account-sessions", 60);
  if (denied) return denied;
  const [sessions, history] = await Promise.all([listSessions(user.id), securityHistory(user.id)]);
  return NextResponse.json({ ok: true, sessions, history }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Signs out one other device, or all of them. */
export async function DELETE(request: Request) {
  const { user, denied } = await signedIn("account-sessions-end", 20);
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.denied) return body.denied;
  return answer("others" in body.data ? await endOtherSessions(user) : await endSession(user, body.data.id));
}
