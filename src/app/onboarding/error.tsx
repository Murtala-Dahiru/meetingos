"use client";

import { ErrorPage } from "@/components/shared/error-page";

/** Not knowing how far somebody came is no reason to call them done: they stay here and try again. */
export default function OnboardingError(props: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorPage {...props} title="Your setup couldn't be loaded" description="What you entered so far is saved. Try again in a moment." />;
}
