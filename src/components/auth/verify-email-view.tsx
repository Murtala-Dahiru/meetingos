"use client";

import * as React from "react";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { AuthNotice } from "@/components/auth/auth-notice";
import { Button, buttonVariants } from "@/components/ui/button";
import { authGateway } from "@/lib/auth";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * Honest verification state for this environment: accounts are active
 * immediately after sign-up. Verification *emails* require a delivery
 * provider that isn't configured yet — this screen says so instead of
 * pretending a link was sent.
 */
export function VerifyEmailView({ email }: { email?: string }) {
  const [resending, setResending] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  async function handleResend() {
    setResending(true);
    const result = await authGateway.resendVerification(email ?? "");
    setResending(false);
    if (!result.ok) setNotice(result.message);
  }

  return (
    <div className="space-y-6">
      <div className="flex size-12 items-center justify-center rounded-xl border border-brand-100 bg-brand-50 text-brand-600">
        <MailCheck className="size-6" aria-hidden="true" />
      </div>

      {notice ? (
        <AuthNotice message={notice}>
          <Link
            href={routes.signIn}
            className="text-info-700 underline underline-offset-4 transition-colors hover:text-info-600"
          >
            Back to sign in
          </Link>
        </AuthNotice>
      ) : (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {email ? (
            <>
              <span className="font-medium text-foreground">{email}</span> is active — you can
              sign in right away. Verification emails arrive once the email provider is connected
              in this environment; nothing was sent.
            </>
          ) : (
            "Your account is active — you can sign in right away. Verification emails arrive once the email provider is connected in this environment; nothing was sent."
          )}
        </p>
      )}

      <div className="flex flex-col gap-2.5">
        <Button
          variant="outline"
          className="w-full"
          loading={resending}
          onClick={handleResend}
        >
          {resending ? "Checking…" : "Resend verification email"}
        </Button>
        <Link
          href={routes.signIn}
          className={cn(
            buttonVariants({ variant: "ghost" }),
            "w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          )}
        >
          Back to sign in
        </Link>
      </div>
    </div>
  );
}
