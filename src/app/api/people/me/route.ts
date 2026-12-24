import { NextResponse } from "next/server";
import { z } from "zod";
import { readBody, reply, signedIn } from "@/lib/server/people/http";
import { getOwnProfile, profileSchema, saveOwnProfile, setAddressMatchable } from "@/lib/server/people/profiles";

/** One's own profile: read, change, and choose which proven addresses recognize one. */
export async function GET() {
  const { user, denied } = await signedIn("people-me", 60);
  return denied ?? NextResponse.json({ ok: true, data: await getOwnProfile(user) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: Request) {
  const { user, denied } = await signedIn("people-me-write", 20);
  if (denied) return denied;
  const body = await readBody(request, profileSchema);
  return body.denied ?? reply(await saveOwnProfile(user, body.data));
}

export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-me-write", 20);
  if (denied) return denied;
  const body = await readBody(request, z.object({ address: z.string().max(320), matchable: z.boolean() }));
  return body.denied ?? reply(await setAddressMatchable(user.id, body.data.address, body.data.matchable));
}
