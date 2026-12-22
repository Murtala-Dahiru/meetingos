import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { VerifyEmailView } from "@/components/auth/verify-email-view";

export const metadata: Metadata = {
  title: "Verify email",
  description: "Confirm your email address to activate your MeetingOS account.",
};

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string }>;
}) {
  const { email } = await searchParams;

  return (
    <AuthShell
      title="Verify your email"
      description="One click and your workspace is ready."
    >
      <VerifyEmailView email={email} />
    </AuthShell>
  );
}
