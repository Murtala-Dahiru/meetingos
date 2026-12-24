import { readBody, reply, signedIn } from "@/lib/server/people/http";
import { tagSchema } from "@/lib/server/people/model";
import { deleteTag, updateTag } from "@/lib/server/people/tags";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const { user, denied } = await signedIn("people-write", 40);
  if (denied) return denied;
  const body = await readBody(request, tagSchema);
  return body.denied ?? reply(await updateTag(user.id, (await params).id, body.data));
}

/** Removes the tag from everybody who has it; nobody else changes. */
export async function DELETE(_request: Request, { params }: Params) {
  const { user, denied } = await signedIn("people-write", 40);
  return denied ?? reply(await deleteTag(user.id, (await params).id));
}
