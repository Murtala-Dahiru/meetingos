import { z } from "zod";
import { readBody, signedIn } from "@/lib/server/people/http";
import { answer } from "@/lib/server/settings/http";
import { changePassword } from "@/lib/server/settings/security";

const schema = z.object({
  current: z.string().min(1, "Enter your current password.").max(200),
  next: z.string().min(8, "Use at least 8 characters with a letter and a number.").max(200).refine((value) => /[a-zA-Z]/.test(value) && /[0-9]/.test(value), "Use at least 8 characters with a letter and a number."),
});

export async function POST(request: Request) {
  const { user, denied } = await signedIn("account-secret", 6);
  if (denied) return denied;
  const body = await readBody(request, schema);
  return body.denied ?? answer(await changePassword(user, body.data.current, body.data.next));
}
