import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { getSessionClaims } from "@/lib/server/session";

export const metadata: Metadata = {
  title: "Reset password",
  description: "Choose a new password for your MeetingOS account.",
};

export const dynamic = "force-dynamic";

/**
 * Reached from the recovery email via /auth/callback, which establishes a
 * recovery session. Without one there is nothing to reset against.
 */
export default async function ResetPasswordPage() {
  const claims = await getSessionClaims();
  const ready = Boolean(claims?.methods.some((m) => m === "recovery" || m === "otp"));

  return (
    <AuthShell
      title="Choose a new password"
      description="Your reset link is valid for a limited time."
    >
      <ResetPasswordForm ready={ready} />
    </AuthShell>
  );
}
