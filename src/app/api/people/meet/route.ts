import { z } from "zod";
import { inviteToMeeting } from "@/lib/server/people/actions";
import { readBody, reply, signedIn } from "@/lib/server/people/http";

/** Asks somebody into a meeting the user just started. */
export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-meet", 20);
  if (denied) return denied;
  const body = await readBody(request, z.object({ meetingId: z.string().min(1).max(64), ref: z.string().min(1).max(330) }));
  return body.denied ?? reply(await inviteToMeeting(user, body.data.meetingId, body.data.ref));
}
