import type { Metadata } from "next";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";

export const metadata: Metadata = {
  title: "Onboarding",
  description: "Set up your MeetingOS workspace in a few quick steps.",
};

export default function OnboardingPage() {
  return <OnboardingWizard />;
}
