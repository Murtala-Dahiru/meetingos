import { NextResponse } from "next/server";
import { z } from "zod";
import { readBody, refuse, reply, signedIn } from "@/lib/server/people/http";
import { listSharedContacts, listShares, setShare } from "@/lib/server/people/shares";

/** ?contact=… : where one's own contact is shared. Otherwise contacts shared with ?org=…, searched with ?q=… */
export async function GET(request: Request) {
  const { user, denied } = await signedIn("people-shares", 90);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  const contactId = query.get("contact");
  if (!contactId) return NextResponse.json({ ok: true, ...(await listSharedContacts(user.id, { organizationId: query.get("org"), q: query.get("q"), page: Number.parseInt(query.get("page") ?? "1", 10) || 1 })) });
  const shares = await listShares(user.id, contactId);
  return shares ? NextResponse.json({ ok: true, ...shares }) : refuse(404, "Contact not found.", "not-found");
}

export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-write", 40);
  if (denied) return denied;
  const body = await readBody(request, z.object({ contactId: z.string().min(1).max(64), organizationId: z.string().min(1).max(64), shared: z.boolean() }));
  return body.denied ?? reply(await setShare(user.id, body.data.contactId, body.data.organizationId, body.data.shared));
}
