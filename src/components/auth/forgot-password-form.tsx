"use client";

import * as React from "react";
import { AuthNotice } from "@/components/auth/auth-notice";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authGateway } from "@/lib/auth";
import { validateEmail } from "@/lib/validation";

export function ForgotPasswordForm({ expired = false }: { expired?: boolean }) {
  const [email, setEmail] = React.useState("");
  const [error, setError] = React.useState<string>();
  const [submitting, setSubmitting] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(
    expired ? "That reset link has expired or was already used. Request a new one below." : null,
  );
  const [sentTo, setSentTo] = React.useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextError = validateEmail(email);
    setError(nextError ?? undefined);
    if (nextError) return;

    setSubmitting(true);
    const result = await authGateway.requestPasswordReset(email);
    setSubmitting(false);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    setFailure(null);
    setSentTo(email.trim().toLowerCase());
  }

  if (sentTo) {
    return (
      <div role="status" className="space-y-3 text-sm leading-relaxed text-muted-foreground">
        <p>
          If <span className="font-medium text-foreground">{sentTo}</span> has a MeetingOS account,
          a reset link is on its way. It works once and expires after a short time.
        </p>
        <p>Didn&apos;t arrive within a few minutes? Check spam, or request another link.</p>
        <Button variant="outline" className="w-full" onClick={() => setSentTo(null)}>
          Use a different email
        </Button>
      </div>
    );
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
