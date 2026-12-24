import { NextResponse } from "next/server";
import { readBody, refuse, signedIn } from "@/lib/server/people/http";
import { saveSchedule, schedulePatch } from "@/lib/server/settings/schedule";

/** Changes some of the caller's own time and calendar choices. */
export async function PATCH(request: Request) {
  const { user, denied } = await signedIn("account-preferences", 120);
  if (denied) return denied;
  const body = await readBody(request, schedulePatch);
  if (body.denied) return body.denied;
  const result = await saveSchedule(user.id, body.data);
  return result.ok ? NextResponse.json(result) : refuse(400, result.message, "invalid");
}
