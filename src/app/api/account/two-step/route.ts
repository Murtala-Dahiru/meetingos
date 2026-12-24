import { z } from "zod";
import { readBody, signedIn } from "@/lib/server/people/http";
import { answer } from "@/lib/server/settings/http";
import { finishTwoStep, startTwoStep, stopTwoStep } from "@/lib/server/settings/security";

const password = z.string().min(1, "Enter your password.").max(200);
const schema = z.discriminatedUnion("step", [
  z.object({ step: z.literal("start"), password }),
  z.object({ step: z.literal("finish"), factorId: z.string().uuid(), code: z.string().trim().regex(/^\d{6}$/, "Enter the 6 digits from the app.") }),
  z.object({ step: z.literal("stop"), password }),
]);

export async function POST(request: Request) {
  const { user, denied } = await signedIn("account-secret", 12);
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.denied) return body.denied;
  const input = body.data;
  if (input.step === "start") return answer(await startTwoStep(user, input.password));
  if (input.step === "finish") return answer(await finishTwoStep(user, input.factorId, input.code));
  return answer(await stopTwoStep(user, input.password));
}
