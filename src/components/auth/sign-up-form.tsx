"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Circle } from "lucide-react";
import { AuthNotice } from "@/components/auth/auth-notice";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { CheckboxLabel } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authGateway } from "@/lib/auth";
import { routes } from "@/lib/routes";
import { validateEmail, validateName, validatePassword } from "@/lib/validation";

function PasswordRules({ password }: { password: string }) {
  const rules = [
    { label: "At least 8 characters", met: password.length >= 8 },
    { label: "At least one letter and one number", met: /[a-zA-Z]/.test(password) && /[0-9]/.test(password) },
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
        </span>
      ))}
    </div>
  );
}

export function SignUpForm() {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [keepPosted, setKeepPosted] = React.useState(true);
  const [errors, setErrors] = React.useState<{
    name?: string;
    email?: string;
    password?: string;
  }>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);

  function validateField(field: "name" | "email" | "password") {
    const error =
      field === "name"
        ? validateName(name)
        : field === "email"
          ? validateEmail(email)
          : validatePassword(password);
    setErrors((current) => ({ ...current, [field]: error ?? undefined }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = {
      name: validateName(name) ?? undefined,
      email: validateEmail(email) ?? undefined,
      password: validatePassword(password) ?? undefined,
    };
    setErrors(nextErrors);
    if (nextErrors.name || nextErrors.email || nextErrors.password) return;

    setSubmitting(true);
    const result = await authGateway.signUp({ name, email, password });
    if (result.ok) {
      const data = result.data as { confirmationRequired?: boolean } | undefined;
      if (data?.confirmationRequired === false) {
        router.replace(routes.onboarding);
        router.refresh();
      } else {
        router.push(`${routes.verifyEmail}?email=${encodeURIComponent(email)}&sent=1`);
      }
      return;
    }
    setSubmitting(false);
    setFailure(result.message);
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-5">
      {failure ? <AuthNotice message={failure} /> : null}

      <Field label="Full name" htmlFor="sign-up-name" error={errors.name}>
        <Input
          autoComplete="name"
          placeholder="Ada Lovelace"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => validateField("name")}
        />
      </Field>

      <Field label="Work email" htmlFor="sign-up-email" error={errors.email}>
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
        description="Use at least 8 characters with a mix of letters and numbers."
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

      <CheckboxLabel
        id="sign-up-updates"
        label="Keep me posted on launch updates and preview access"
        description="Only product news from MeetingOS. Unsubscribe anytime."
        checked={keepPosted}
        onCheckedChange={(checked) => setKeepPosted(checked === true)}
      />

      <Button type="submit" className="w-full" loading={submitting}>
        {submitting ? "Creating account…" : "Create account"}
      </Button>

      <p className="text-center text-xs leading-relaxed text-subtle-foreground">
        By continuing you acknowledge that MeetingOS is in early preview.
      </p>
    </form>
  );
}
