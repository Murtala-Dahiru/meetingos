import { NextResponse } from "next/server";
import { z } from "zod";
import { oauthConfigured, startAuthorization } from "@/lib/server/inbox/providers/oauth";
import { ADDRESS_BOOKS, disconnectAddressBook, listAddressBooks, readAddressBook } from "@/lib/server/people/address-books";
import { readBody, refuse, reply, signedIn } from "@/lib/server/people/http";
import { cardsToCsv } from "@/lib/server/people/import-export";

export const maxDuration = 120;

const schema = z.object({ action: z.enum(["connect", "read", "disconnect"]), provider: z.enum(["google-contacts", "outlook-contacts"]) });

/** Address books the user can import from. Tokens and settings never leave the server. */
export async function GET() {
  const { user, denied } = await signedIn("people-books", 60);
  return denied ?? NextResponse.json({ ok: true, books: await listAddressBooks(user.id) }, { headers: { "Cache-Control": "private, no-store" } });
}

/** "connect" returns the consent page's address, "read" the people for the preview. */
export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-books-write", 15);
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.denied) return body.denied;
  const { action, provider } = body.data;
  if (action === "disconnect") {
    await disconnectAddressBook(user.id, provider);
    return NextResponse.json({ ok: true });
  }
  if (action === "connect") {
    if (!oauthConfigured(provider)) return refuse(503, `${ADDRESS_BOOKS.find((book) => book.id === provider)!.name} isn't set up on this server yet.`, "unavailable");
    return NextResponse.json({ ok: true, url: await startAuthorization(user.id, provider, null) });
  }
  const read = await readAddressBook(user.id, provider);
  return read.ok ? NextResponse.json({ ok: true, csv: cardsToCsv(read.people), total: read.people.length, more: read.more }, { headers: { "Cache-Control": "private, no-store" } }) : reply(read);
}
