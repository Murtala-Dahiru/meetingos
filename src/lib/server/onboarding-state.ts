import "server-only";
import { createServerSupabase } from "@/lib/server/supabase";
import { readOnboarding, type OnboardingState } from "@/lib/onboarding";

/**
 * How far the setup of an account has come. It is kept with the Supabase
 * account, so it follows the person to any device. It decides which page to
 * suggest and never what somebody may do: people can change it themselves.
 */

/**
 * Asks Supabase, not the token, which can be an hour behind. Throws when there
 * is no answer: an account nobody could look up is not one that is set up.
 */
export async function getOnboarding(): Promise<OnboardingState> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error(`The state of the setup is unknown (${error?.code ?? error?.status ?? "no user"})`);
  return readOnboarding(data.user.user_metadata?.onboarding);
}

/** From the token, without a request. Good enough for a reminder. */
export async function peekOnboarding(): Promise<OnboardingState> {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  const metadata = data?.claims?.user_metadata as { onboarding?: unknown } | undefined;
  return readOnboarding(metadata?.onboarding);
}

export async function setOnboarding(state: OnboardingState): Promise<boolean> {
  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.updateUser({ data: { onboarding: state } });
  if (error) return false;
  // Puts the new state in the token as well, for peekOnboarding.
  await supabase.auth.refreshSession().catch(() => undefined);
  return true;
}
