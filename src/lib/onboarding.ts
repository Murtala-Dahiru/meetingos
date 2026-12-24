/** The setup of a new account: three short steps, each saved when it is left. */
export const ONBOARDING_STEPS = ["profile", "workspace", "preferences"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export interface OnboardingState {
  /** "none": an account from before this existed, or made for it. Nobody is asked. */
  status: "pending" | "later" | "done" | "none";
  step: OnboardingStep;
}

export function readOnboarding(value: unknown): OnboardingState {
  const from = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const status = from.status === "pending" || from.status === "later" || from.status === "done" ? from.status : "none";
  return { status, step: ONBOARDING_STEPS.find((step) => step === from.step) ?? "profile" };
}

export function stepAfter(step: OnboardingStep): OnboardingStep | null {
  return ONBOARDING_STEPS[ONBOARDING_STEPS.indexOf(step) + 1] ?? null;
}

/** The token in a pasted invitation link, or null. */
export function invitationToken(pasted: string): string | null {
  return /(?:^|\/invite\/)([A-Za-z0-9_-]{20,200})\/?(?:[?#].*)?$/.exec(pasted.trim())?.[1] ?? null;
}
