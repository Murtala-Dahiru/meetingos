"use client";

import * as React from "react";
import { AuthNotice } from "@/components/auth/auth-notice";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/communicate/client";

export function AcceptGuestButton({ token }: { token: string }) {
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  async function accept() {
    setBusy(true);
    const result = await api<{ conversationId: string | null }>("guests/accept", { body: { token } });
    if (result.ok) return window.location.replace(result.data.conversationId ? `/communicate/${result.data.conversationId}` : "/communicate");
    setBusy(false);
    setProblem(result.message);
  }
  return (
    <div className="space-y-4">
      {problem ? <AuthNotice message={problem} /> : null}
      <Button className="w-full" loading={busy} onClick={() => void accept()}>{busy ? "Joining…" : "Join the conversation"}</Button>
    </div>
  );
}
