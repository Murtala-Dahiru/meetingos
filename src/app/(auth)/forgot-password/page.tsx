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
  searchParams: Promise<{ expired?: string }>;
}) {
  const { expired } = await searchParams;
  return (
    <AuthShell
      title="Reset your password"
      description="We'll email you a secure link to choose a new one."
      footer={
        <p>
          Remembered it after all?{" "}
          <Link
            href={routes.signIn}
            className="font-medium text-brand-600 transition-colors hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:rounded-sm focus-visible:ring-brand-500/60"
          >
            Back to sign in
          </Link>
        </p>
      }
    >
      <ForgotPasswordForm expired={expired === "1"} />
    </AuthShell>
  );
}
