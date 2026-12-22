import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { AuthNotice } from "@/components/auth/auth-notice";
import { SignInForm } from "@/components/auth/sign-in-form";
import { DemoSignInButton } from "@/components/auth/demo-sign-in-button";
import { routes } from "@/lib/routes";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to your MeetingOS workspace.",
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; link?: string }>;
}) {
  const { next, link } = await searchParams;
  const demoEnabled = process.env.DEMO_MODE_ENABLED === "true";
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : undefined;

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
      {link === "expired" ? (
        <div className="mb-5">
          <AuthNotice message="That link has expired or was already used. Sign in, or request a new confirmation email." />
        </div>
      ) : null}
      <SignInForm next={safeNext} />
      {demoEnabled ? <DemoSignInButton /> : null}
    </AuthShell>
  );
}
