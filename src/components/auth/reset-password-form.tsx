"use client";

import * as React from "react";
import Link from "next/link";
import { Link2Off } from "lucide-react";
import { AuthNotice } from "@/components/auth/auth-notice";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { EmptyState } from "@/components/ui/empty-state";
import { useRouter } from "next/navigation";
import { authGateway } from "@/lib/auth";
import { routes } from "@/lib/routes";
import { withNext } from "@/lib/safe-next";
import {
  validatePassword,
  validatePasswordMatch,
} from "@/lib/validation";

export function ResetPasswordForm({ ready }: { ready: boolean }) {
  const router = useRouter();
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [errors, setErrors] = React.useState<{ password?: string; confirm?: string }>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);

  // No recovery session — the link was missing, expired or already used.
  if (!ready) {
    return (
      <div>
        <EmptyState
          icon={Link2Off}
          title="This reset link is not valid"
          description="Reset links work once and expire after a short time. Request a fresh link to continue."
          actions={
            <Link
              href={routes.forgotPassword}
              className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-3.5 text-sm font-medium text-white shadow-xs transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2"
            >
              Request a new link
            </Link>
          }
        />
      </div>
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = {
      password: validatePassword(password) ?? undefined,
      confirm: validatePasswordMatch(password, confirm) ?? undefined,
    };
    setErrors(nextErrors);
    if (nextErrors.password || nextErrors.confirm) return;

    setSubmitting(true);
    const result = await authGateway.resetPassword({ password });
    if (result.ok) {
      router.replace(routes.app.home);
      router.refresh();
      return;
    }
    if (result.code === "mfa-required") {
      // The account asks for a code first. After it, this page is back.
      router.push(withNext(routes.signIn, routes.resetPassword));
      return;
    }
    setSubmitting(false);
    setFailure(result.message);
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-5">
      {failure ? <AuthNotice tone="danger" message={failure} /> : null}

      <Field
        label="New password"
        htmlFor="reset-password"
        error={errors.password}
        description="Use at least 8 characters with a mix of letters and numbers."
      >
        <PasswordInput
          autoComplete="new-password"
          placeholder="Create a new password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          onBlur={() =>
            setErrors((current) => ({
              ...current,
              password: validatePassword(password) ?? undefined,
            }))
          }
        />
      </Field>

      <Field label="Confirm new password" htmlFor="reset-password-confirm" error={errors.confirm}>
        <PasswordInput
          autoComplete="new-password"
          placeholder="Re-enter your new password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          onBlur={() =>
            setErrors((current) => ({
              ...current,
              confirm: validatePasswordMatch(password, confirm) ?? undefined,
            }))
          }
        />
      </Field>

      <Button type="submit" className="w-full" loading={submitting}>
        {submitting ? "Updating password…" : "Update password"}
      </Button>
    </form>
  );
}
