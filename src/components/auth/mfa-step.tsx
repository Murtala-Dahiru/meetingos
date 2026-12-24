"use client";

import * as React from "react";
import { AuthNotice } from "@/components/auth/auth-notice";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authGateway } from "@/lib/auth";

/** After the password: the code from the authenticator app. */
export function MfaStep({ onDone, onBack }: { onDone: (data?: { setup?: boolean; startPage?: string }) => void; onBack: () => void }) {
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [failure, setFailure] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const digits = code.replace(/\s/g, "");
    if (!/^\d{6}$/.test(digits)) return setError("Enter the 6 digits from your app.");
    setBusy(true);
    setError(null);
    setFailure(null);
    const result = await authGateway.answerCode(digits);
    if (result.ok) return onDone(result.data);
    setBusy(false);
    if (result.code === "invalid-code") setError(result.message);
    else setFailure(result.message);
  }
  async function back() {
    // The password already opened half a session.
    await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => undefined);
    onBack();
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="space-y-5">
      {failure ? <AuthNotice tone="danger" message={failure} /> : null}
      <Field label="Code from your authenticator app" htmlFor="mfa-code" error={error} description="Two-step verification is on for this account.">
        <Input inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={7} value={code} onChange={(event) => setCode(event.target.value)} className="tabular tracking-[0.2em]" />
      </Field>
      <Button type="submit" className="w-full" loading={busy}>{busy ? "Checking…" : "Continue"}</Button>
      <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={() => void back()}>Use another account</Button>
    </form>
  );
}
