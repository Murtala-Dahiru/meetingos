"use client";

import * as React from "react";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { AuthNotice } from "@/components/auth/auth-notice";
import { Button, buttonVariants } from "@/components/ui/button";
import { authGateway } from "@/lib/auth";
import { routes } from "@/lib/routes";
import { withNext } from "@/lib/safe-next";
import { cn } from "@/lib/utils";

/**
 * Shown after registration (and when signing in with an unconfirmed email).
 * Supabase Auth sends the confirmation email; the account has no session
 * until the link is opened (/auth/callback).
 */
export function VerifyEmailView({ email, next }: { email?: string; next?: string }) {
  const [resending, setResending] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function handleResend() {
    if (!email) return;
    setResending(true);
    const result = await authGateway.resendVerification(email, next);
    setResending(false);
    setNotice(
      result.ok
        ? { tone: "ok", text: "A new confirmation link is on its way." }
        : { tone: "error", text: result.message },
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex size-12 items-center justify-center rounded-xl border border-brand-100 bg-brand-50 text-brand-600">
        <MailCheck className="size-6" aria-hidden="true" />
      </div>

      <p className="text-sm leading-relaxed text-muted-foreground">
        {email ? (
          <>
            We sent a confirmation link to{" "}
            <span className="font-medium text-foreground">{email}</span>. Open it in this browser to
            activate your account. The link works once and expires after a short time.
          </>
        ) : (
          "Open the confirmation link we emailed you to activate your account. The link works once and expires after a short time."
        )}
      </p>

      <p className="text-sm leading-relaxed text-muted-foreground">
        Nothing there? Look in the spam folder. If this address already has an account, no email is
        sent: sign in, or{" "}
        <Link href={routes.forgotPassword} className="font-medium text-foreground underline decoration-border-strong underline-offset-4 hover:decoration-foreground">reset the password</Link>.
      </p>

      {notice ? (
        notice.tone === "error" ? (
          <AuthNotice tone="danger" message={notice.text} />
        ) : (
          <p role="status" className="text-sm text-success-700">
            {notice.text}
          </p>
        )
      ) : null}

      <div className="flex flex-col gap-2.5">
        {email ? (
          <Button variant="outline" className="w-full" loading={resending} onClick={handleResend}>
            {resending ? "Sending…" : "Resend confirmation email"}
          </Button>
        ) : null}
        <Link
          href={withNext(routes.signIn, next)}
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
