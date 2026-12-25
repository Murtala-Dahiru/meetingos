import { NextResponse } from "next/server";
import { stepAfter } from "@/lib/onboarding";
import { onboardingSchema, saveOnboarding } from "@/lib/server/onboarding";
import { getOnboarding, setOnboarding } from "@/lib/server/onboarding-state";
import { readBody, refuse, signedIn } from "@/lib/server/people/http";
import { statusOf } from "@/lib/server/people/model";
import { AUTH_COOKIE_OPTIONS } from "@/lib/server/supabase";
import { ACTIVE_ORG_COOKIE } from "@/lib/server/tenant";

/** Saves one step of the setup and remembers how far the person has come. */
export async function POST(request: Request) {
  const { user, denied } = await signedIn("onboarding", 30);
  if (denied) return denied;
  const body = await readBody(request, onboardingSchema);
  if (body.denied) return body.denied;
  const input = body.data;
  const lost = () => refuse(502, "Your answers are saved, but not how far you came. Try again.");

  if (input.step === "later") {
    const state = await getOnboarding().catch(() => null);
    if (!state) return refuse(502, "That couldn't be saved. Try again.");
    return (await setOnboarding({ status: "later", step: state.step })) ? NextResponse.json({ ok: true }) : lost();
  }
  const saved = await saveOnboarding(user, input);
  if (!saved.ok) return NextResponse.json(saved, { status: statusOf(saved.code) });
  const next = stepAfter(input.step);
  if (!(await setOnboarding(next ? { status: "pending", step: next } : { status: "done", step: input.step }))) return lost();
  const response = NextResponse.json({ ok: true });
  // The new organization becomes the active one, as when it is made in Settings.
  if (saved.organizationId) response.cookies.set(ACTIVE_ORG_COOKIE, saved.organizationId, AUTH_COOKIE_OPTIONS);
  return response;
}
