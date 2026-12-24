import { NextResponse } from "next/server";
import { directoryOptions } from "@/lib/server/people/directory";
import { readBody, reply, signedIn } from "@/lib/server/people/http";
import { tagSchema } from "@/lib/server/people/model";
import { createTag } from "@/lib/server/people/tags";

export async function GET() {
  const { user, denied } = await signedIn("people-list", 120);
  if (denied) return denied;
  return NextResponse.json({ ok: true, ...(await directoryOptions(user.id)) });
}

export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-write", 40);
  if (denied) return denied;
  const body = await readBody(request, tagSchema);
  return body.denied ?? reply(await createTag(user.id, body.data));
}
