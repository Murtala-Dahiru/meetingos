import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { SignUpForm } from "@/components/auth/sign-up-form";
import { routes } from "@/lib/routes";
import { safePath, withNext } from "@/lib/safe-next";
import { signInState } from "@/lib/server/settings/sign-in-state";

export const metadata: Metadata = {
  title: "Create account",
  description: "Create your MeetingOS account and claim your workspace.",
};

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safePath((await searchParams).next) ?? undefined;
  await signInState(next);
  return (
    <AuthShell
      title="Create your account"
      description="One account for every meeting, message, and relationship that matters."
      footer={
        <p>
          Already have an account?{" "}
          <Link
            href={withNext(routes.signIn, next)}
            className="font-medium text-foreground underline decoration-border-strong underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:rounded-sm focus-visible:ring-brand-500/60"
          >
            Sign in
          </Link>
        </p>
      }
    >
      <SignUpForm next={next} />
    </AuthShell>
  );
}
