import { deleteContact, updateContact } from "@/lib/server/people/contacts";
import { readBody, reply, signedIn } from "@/lib/server/people/http";
import { contactUpdateSchema } from "@/lib/server/people/model";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const { user, denied } = await signedIn("people-write", 40);
  if (denied) return denied;
  const body = await readBody(request, contactUpdateSchema);
  return body.denied ?? reply(await updateContact(user.id, (await params).id, body.data));
}

/** Deletes for good. Archiving is the reversible way (see ops). */
export async function DELETE(_request: Request, { params }: Params) {
  const { user, denied } = await signedIn("people-write", 40);
  return denied ?? reply(await deleteContact(user.id, (await params).id));
}
