"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { AuthNotice } from "@/components/auth/auth-notice";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { CheckboxLabel } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authGateway } from "@/lib/auth";
import { routes } from "@/lib/routes";
import { validateEmail, validatePassword } from "@/lib/validation";

export function SignInForm({ next }: { next?: string }) {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [remember, setRemember] = React.useState(true);
  const [errors, setErrors] = React.useState<{ email?: string; password?: string }>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = React.useState(false);

  function validateField(field: "email" | "password") {
    const error =
      field === "email" ? validateEmail(email) : validatePassword(password);
    setErrors((current) => ({ ...current, [field]: error ?? undefined }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = {
      email: validateEmail(email) ?? undefined,
      password: validatePassword(password) ?? undefined,
    };
    setErrors(nextErrors);
    if (nextErrors.email || nextErrors.password) return;

    setSubmitting(true);
    const result = await authGateway.signIn({ email, password, remember });
    if (result.ok) {
      router.replace(next ?? routes.app.home);
      router.refresh();
      return;
    }
    setSubmitting(false);
    setUnconfirmed(result.code === "email-not-confirmed");
    setFailure(result.message);
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-5">
      {failure ? (
        <AuthNotice message={failure}>
          {unconfirmed ? (
            <Link
              href={`${routes.verifyEmail}?email=${encodeURIComponent(email)}`}
              className="text-info-700 underline underline-offset-4 transition-colors hover:text-info-600"
            >
              Resend the confirmation email
            </Link>
          ) : (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link
              href={routes.signUp}
              className="inline-flex items-center gap-1 text-info-700 underline underline-offset-4 transition-colors hover:text-info-600"
            >
              Create an account
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
            <Link
              href={routes.forgotPassword}
              className="inline-flex items-center gap-1 text-info-700 underline underline-offset-4 transition-colors hover:text-info-600"
            >
              Reset your password
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </span>
          )}
        </AuthNotice>
      ) : null}

      <Field label="Email" htmlFor="sign-in-email" error={errors.email}>
        <Input
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          onBlur={() => validateField("email")}
        />
      </Field>

      <Field
        label="Password"
        htmlFor="sign-in-password"
        error={errors.password}
        labelAction={
          <Link
            href={routes.forgotPassword}
            className="text-xs font-medium text-brand-600 transition-colors hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:rounded-sm focus-visible:ring-brand-500/60"
          >
            Forgot password?
          </Link>
        }
      >
        <PasswordInput
          autoComplete="current-password"
          placeholder="Enter your password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          onBlur={() => validateField("password")}
        />
      </Field>

      <CheckboxLabel
        id="sign-in-remember"
        label="Keep me signed in on this device"
        checked={remember}
        onCheckedChange={(checked) => setRemember(checked === true)}
      />

      <Button type="submit" className="w-full" loading={submitting}>
        {submitting ? "Signing in…" : "Sign in"}
      </Button>

      <p className="text-center text-xs leading-relaxed text-subtle-foreground">
        Single sign-on (Google, Microsoft) arrives with the integrations phase.
      </p>
    </form>
  );
}
