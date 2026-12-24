"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Circle } from "lucide-react";
import { AuthNotice } from "@/components/auth/auth-notice";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authGateway } from "@/lib/auth";
import { routes } from "@/lib/routes";
import { withNext } from "@/lib/safe-next";
import { validateEmail, validateName, validatePassword, validatePasswordMatch } from "@/lib/validation";

function PasswordRules({ password }: { password: string }) {
  const rules = [
    { label: "At least 8 characters", met: password.length >= 8 },
    { label: "At least one letter and one number", met: /[a-zA-Z]/.test(password) && /[0-9]/.test(password) },
    { label: "Better still: 12 or more", met: password.length >= 12 },
  ];
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {rules.map((rule) => (
        <span
          key={rule.label}
          className={
            "inline-flex items-center gap-1.5 text-xs " +
            (rule.met ? "text-success-700" : "text-subtle-foreground")
          }
        >
          {rule.met ? (
            <Check className="size-3" strokeWidth={3} aria-hidden="true" />
          ) : (
            <Circle className="size-3" aria-hidden="true" />
          )}
          {rule.label}
          <span className="sr-only">{rule.met ? "(done)" : "(not yet)"}</span>
        </span>
      ))}
    </div>
  );
}

export function SignUpForm({ next }: { next?: string }) {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [errors, setErrors] = React.useState<{
    name?: string;
    email?: string;
    password?: string;
    confirm?: string;
  }>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);

  function validateField(field: "name" | "email" | "password" | "confirm") {
    const error =
      field === "name"
        ? validateName(name)
        : field === "email"
          ? validateEmail(email)
          : field === "password"
            ? validatePassword(password)
            : validatePasswordMatch(password, confirm);
    setErrors((current) => ({ ...current, [field]: error ?? undefined }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = {
      name: validateName(name) ?? undefined,
      email: validateEmail(email) ?? undefined,
      password: validatePassword(password) ?? undefined,
      confirm: validatePasswordMatch(password, confirm) ?? undefined,
    };
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;
    setFailure(null);

    setSubmitting(true);
    const result = await authGateway.signUp({ name, email, password, next });
    if (result.ok) {
      const data = result.data as { confirmationRequired?: boolean } | undefined;
      if (data?.confirmationRequired === false) {
        router.replace(next ?? routes.onboarding);
        router.refresh();
      } else {
        router.push(withNext(`${routes.verifyEmail}?email=${encodeURIComponent(email.trim())}`, next));
      }
      return;
    }
    setSubmitting(false);
    setFailure(result.message);
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-5">
      {failure ? <AuthNotice tone="danger" message={failure} /> : null}

      <Field label="Full name" htmlFor="sign-up-name" error={errors.name}>
        <Input
          autoComplete="name"
          placeholder="Ada Lovelace"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => validateField("name")}
        />
      </Field>

      <Field label="Email" htmlFor="sign-up-email" error={errors.email}>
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
        htmlFor="sign-up-password"
        error={errors.password}
      >
        <PasswordInput
          autoComplete="new-password"
          placeholder="Create a password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          onBlur={() => validateField("password")}
        />
      </Field>

      <PasswordRules password={password} />

      <Field label="Repeat the password" htmlFor="sign-up-confirm" error={errors.confirm}>
        <PasswordInput
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          onBlur={() => (confirm ? validateField("confirm") : undefined)}
        />
      </Field>

      <Button type="submit" className="w-full" loading={submitting}>
        {submitting ? "Creating account…" : "Create account"}
      </Button>

      <p className="text-center text-xs leading-relaxed text-subtle-foreground">
        MeetingOS is in early access. Read the draft{" "}
        <Link href={routes.terms} className="underline underline-offset-4 hover:text-foreground">terms</Link> and{" "}
        <Link href={routes.privacy} className="underline underline-offset-4 hover:text-foreground">privacy notice</Link>.
        We use your name and email address to run your account.
      </p>
    </form>
  );
}
