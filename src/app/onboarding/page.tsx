import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { withNext } from "@/lib/safe-next";
import { routes } from "@/lib/routes";
import { loadOnboarding } from "@/lib/server/onboarding";
import { getOnboarding } from "@/lib/server/onboarding-state";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Set up your account", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Setup of a new account. Accounts that are set up, or never needed it, go to Home. */
export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect(withNext(routes.signIn, routes.onboarding));
  const [state, { from }] = await Promise.all([getOnboarding(), searchParams]);
  if (state.status === "done" || state.status === "none" || (state.status === "later" && from === "invitation")) redirect(routes.app.home);
  return <OnboardingWizard initialStep={state.step} data={await loadOnboarding(user)} />;
}
