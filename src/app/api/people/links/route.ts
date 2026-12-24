import { z } from "zod";
import { readBody, reply, signedIn } from "@/lib/server/people/http";
import { setLink } from "@/lib/server/people/links";
import { resolvePerson } from "@/lib/server/people/person";

/** "This contact is that account", or is not. Only for accounts the user knows. */
export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-write", 40);
  if (denied) return denied;
  const body = await readBody(request, z.object({ contactId: z.string().min(1).max(64), person: z.string().min(1).max(64), linked: z.boolean() }));
  if (body.denied) return body.denied;
  const account = (await resolvePerson(user, body.data.person))?.account;
  return reply(account ? await setLink(user.id, body.data.contactId, account.user.id, body.data.linked) : { ok: false, code: "not-found", message: "Person not found." });
}
