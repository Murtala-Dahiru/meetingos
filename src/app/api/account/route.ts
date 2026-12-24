import { z } from "zod";
import { readBody, signedIn } from "@/lib/server/people/http";
import { destroySession } from "@/lib/server/session";
import { deleteAccount } from "@/lib/server/settings/account";
import { answer } from "@/lib/server/settings/http";

export const maxDuration = 120;

const schema = z.object({ password: z.string().min(1, "Enter your password.").max(200), confirm: z.string().max(320) });

/** Deletes the caller's account. */
export async function DELETE(request: Request) {
  const { user, denied } = await signedIn("account-secret", 6);
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.denied) return body.denied;
  const result = await deleteAccount(user, body.data.password, body.data.confirm);
  if (result.ok) await destroySession().catch(() => undefined);
  return answer(result);
}
