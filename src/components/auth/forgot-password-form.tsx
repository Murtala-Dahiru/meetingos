"use client";

import * as React from "react";
import { AuthNotice } from "@/components/auth/auth-notice";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authGateway } from "@/lib/auth";
import { validateEmail } from "@/lib/validation";

export function ForgotPasswordForm() {
  const [email, setEmail] = React.useState("");
  const [error, setError] = React.useState<string>();
  const [submitting, setSubmitting] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextError = validateEmail(email);
    setError(nextError ?? undefined);
    if (nextError) return;

    setSubmitting(true);
    const result = await authGateway.requestPasswordReset(email);
    setSubmitting(false);
    if (!result.ok) setFailure(result.message);
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-5">
      {failure ? <AuthNotice message={failure} /> : null}

      <Field
        label="Email"
        htmlFor="forgot-password-email"
        error={error}
        description="Enter the email you signed up with and we'll send a reset link."
      >
        <Input
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          onBlur={() => setError(validateEmail(email) ?? undefined)}
        />
      </Field>

      <Button type="submit" className="w-full" loading={submitting}>
        {submitting ? "Sending link…" : "Send reset link"}
      </Button>
    </form>
  );
}
