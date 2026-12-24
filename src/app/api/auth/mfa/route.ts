import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/server/audit";
import { fail, limitedEverywhere } from "@/lib/server/auth-http";
import { codeNeeded } from "@/lib/server/session";
import { answerCode } from "@/lib/server/settings/security";
import { signedInAnswer } from "@/lib/server/settings/sign-in-state";

const schema = z.object({ code: z.string().trim().regex(/^\d{6}$/) });

/** The second half of signing in with two-step verification. */
export async function POST(request: Request) {
  const claims = await codeNeeded();
  if (!claims) return fail("invalid-credentials", "Sign in with your password first.", 401);
  // Six digits can be guessed: few tries, also from many computers.
  const blocked = await limitedEverywhere(request, "mfa", 10, { email: claims.email, limit: 15 });
  if (blocked) return blocked;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("invalid-code", "Enter the 6 digits from your app.", 400);
  const answer = await answerCode(parsed.data.code);
  if (!answer.ok) {
    await writeAudit({ userId: claims.sub, action: "auth.sign-in", outcome: "denied", metadata: { reason: "code" } });
    return fail(answer.code === "invalid" ? "invalid-code" : answer.code, answer.message, answer.code === "rate-limited" ? 429 : 403);
  }
  return NextResponse.json({ ok: true, data: { setup: false, ...(await signedInAnswer(claims.sub)) } });
}
