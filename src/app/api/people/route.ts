import { NextResponse } from "next/server";
import { createContact } from "@/lib/server/people/contacts";
import { listDirectory, suggestContacts } from "@/lib/server/people/directory";
import { readBody, reply, signedIn } from "@/lib/server/people/http";
import { CONTACT_SORTS, contactCreateSchema } from "@/lib/server/people/model";

/** The user's own contacts: search and filters (GET), a new one (POST). */

export async function GET(request: Request) {
  const { user, denied } = await signedIn("people-list", 120);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  if (query.get("basic") === "1") return NextResponse.json({ ok: true, contacts: await suggestContacts(user.id, query.get("q") ?? "", 6) });
  const result = await listDirectory(user, {
    q: query.get("q"),
    organizationId: query.get("org"),
    tagId: query.get("tag"),
    starred: query.get("starred") === "1",
    archived: query.get("archived") === "1",
    sort: CONTACT_SORTS.find((sort) => sort === query.get("sort")) ?? "recent",
    page: Number.parseInt(query.get("page") ?? "1", 10) || 1,
  });
  return NextResponse.json({ ok: true, ...result });
}

export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-write", 40);
  if (denied) return denied;
  const body = await readBody(request, contactCreateSchema);
  return body.denied ?? reply(await createContact(user.id, body.data));
}
