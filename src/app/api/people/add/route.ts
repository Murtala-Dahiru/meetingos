import { z } from "zod";
import { addPerson } from "@/lib/server/people/actions";
import { readBody, reply, signedIn } from "@/lib/server/people/http";

/** Adds the person on a card to the user's own contacts, or brings them back from the archive. */
export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-write", 40);
  if (denied) return denied;
  const body = await readBody(request, z.object({ ref: z.string().min(1).max(330), name: z.string().trim().max(120).default("") }));
  return body.denied ?? reply(await addPerson(user, body.data.ref, body.data.name));
}
