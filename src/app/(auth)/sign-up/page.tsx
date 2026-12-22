import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { SignUpForm } from "@/components/auth/sign-up-form";
import { routes } from "@/lib/routes";

export const metadata: Metadata = {
  title: "Create account",
  description: "Create your MeetingOS account and claim your workspace.",
};

export default function SignUpPage() {
  return (
    <AuthShell
      title="Create your account"
      description="One account for every meeting, message, and relationship that matters."
      footer={
        <p>
          Already have an account?{" "}
          <Link
            href={routes.signIn}
            className="font-medium text-brand-600 transition-colors hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:rounded-sm focus-visible:ring-brand-500/60"
          >
            Sign in
          </Link>
        </p>
      }
    >
      <SignUpForm />
    </AuthShell>
  );
}
