import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { AuthNotice } from "@/components/auth/auth-notice";
import { SignInForm } from "@/components/auth/sign-in-form";
import { DemoSignInButton } from "@/components/auth/demo-sign-in-button";
import { routes } from "@/lib/routes";
import { safePath, withNext } from "@/lib/safe-next";
import { signInState } from "@/lib/server/settings/sign-in-state";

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
  const safeNext = safePath(next) ?? undefined;
  const codeNeeded = (await signInState(safeNext)) === "code-needed";

  return (
    <AuthShell
      title="Welcome back"
      description="Sign in to pick up every conversation where you left it."
      footer={
        <p>
          New to MeetingOS?{" "}
          <Link
            href={withNext(routes.signUp, safeNext)}
            className="font-medium text-foreground underline decoration-border-strong underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:rounded-sm focus-visible:ring-brand-500/60"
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
      {link === "browser" ? (
        <div className="mb-5">
          <AuthNotice message="You opened that link in a different browser from the one you signed up in. Your address should be confirmed now: sign in to continue." />
        </div>
      ) : null}
      <SignInForm next={safeNext} codeNeeded={codeNeeded} />
      {demoEnabled ? <DemoSignInButton /> : null}
    </AuthShell>
  );
}
