import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { routes } from "@/lib/routes";

export const metadata: Metadata = {
  title: "Forgot password",
  description: "Reset your MeetingOS password.",
};

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ expired?: string; browser?: string }>;
}) {
  const { expired, browser } = await searchParams;
  return (
    <AuthShell
      title="Reset your password"
      description="We'll email you a secure link to choose a new one."
      footer={
        <p>
          Remembered it after all?{" "}
          <Link
            href={routes.signIn}
            className="font-medium text-foreground underline decoration-border-strong underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:rounded-sm focus-visible:ring-brand-500/60"
          >
            Back to sign in
          </Link>
        </p>
      }
    >
      <ForgotPasswordForm problem={browser === "1" ? "Reset links only work in the browser you asked for them in. Request a new one here." : expired === "1" ? "That reset link has expired or was already used. Request a new one below." : null} />
    </AuthShell>
  );
}
