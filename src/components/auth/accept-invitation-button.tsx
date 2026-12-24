"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AuthNotice } from "@/components/auth/auth-notice";
import { Button } from "@/components/ui/button";
import { routes } from "@/lib/routes";

export function AcceptInvitationButton({ token, organizationName }: { token: string; organizationName: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);

  async function accept() {
    setBusy(true);
    const response = await fetch("/api/invitations/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }).catch(() => null);
    const payload = (await response?.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
    if (payload?.ok) {
      // New accounts go on with their setup; everybody else is sent to Home from there.
      router.replace(`${routes.onboarding}?from=invitation`);
      router.refresh();
      return;
    }
    setBusy(false);
    setFailure(payload?.message ?? "Couldn't accept the invitation. Try again.");
  }

  return (
    <div className="space-y-4">
      {failure ? <AuthNotice tone="danger" message={failure} /> : null}
      <Button className="w-full" loading={busy} onClick={accept}>
        {busy ? "Joining…" : `Join ${organizationName}`}
      </Button>
    </div>
  );
}
