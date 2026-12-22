import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { SignInForm } from "@/components/auth/sign-in-form";
import { DemoSignInButton } from "@/components/auth/demo-sign-in-button";
import { routes } from "@/lib/routes";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to your MeetingOS workspace.",
};

export default function SignInPage() {
  return (
    <AuthShell
      title="Welcome back"
      description="Sign in to pick up every conversation where you left it."
      footer={
        <p>
          New to MeetingOS?{" "}
          <Link
            href={routes.signUp}
            className="font-medium text-brand-600 transition-colors hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:rounded-sm focus-visible:ring-brand-500/60"
          >
            Create an account
          </Link>
        </p>
      }
    >
      <SignInForm />
      <DemoSignInButton />
    </AuthShell>
  );
}
