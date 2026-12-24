import { z } from "zod";
import { appOrigin } from "@/lib/server/auth-http";
import { readBody, signedIn } from "@/lib/server/people/http";
import { answer } from "@/lib/server/settings/http";
import { changeEmail } from "@/lib/server/settings/security";

const schema = z.object({ email: z.string().trim().max(320).email("Enter a valid email address."), password: z.string().min(1, "Enter your password.").max(200) });

/** Asks the sign-in service to change the address. It does so once the link it sends was opened. */
export async function POST(request: Request) {
  const { user, denied } = await signedIn("account-secret", 6);
  if (denied) return denied;
  const body = await readBody(request, schema);
  return body.denied ?? answer(await changeEmail(user, body.data.password, body.data.email, appOrigin(request)));
}
