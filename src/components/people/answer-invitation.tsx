"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AuthNotice } from "@/components/auth/auth-notice";
import { Button } from "@/components/ui/button";
import { send } from "./shared";

/** Accept or decline. Accepting from another account waits until the inviter confirms it. */
export function AnswerInvitation({ token, from, otherAddress }: { token: string; from: string; otherAddress: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"yes" | "no" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  async function answer(accept: boolean) {
    setBusy(accept ? "yes" : "no");
    setError(null);
    const result = await send<{ status: "connected" | "to-confirm" | "declined"; contactId: string | null }>("/api/people/invitations", { body: { action: "answer", token, accept } });
    if (!result.ok) {
      setBusy(null);
      return setError(result.message);
    }
    if (result.status === "connected") return router.replace(result.contactId ? `/people/${result.contactId}` : "/people");
    setBusy(null);
    setDone(result.status === "declined" ? "You declined the invitation." : `${from} has to confirm that it's you, because the invitation went to another address. You'll be notified.`);
  }
  if (done) return <div className="space-y-4"><p role="status" className="text-sm leading-relaxed text-foreground">{done}</p><Button variant="outline" className="w-full" onClick={() => router.replace("/people")}>Go to People</Button></div>;
  return (
    <div className="space-y-4">
      {otherAddress ? <p className="text-sm leading-relaxed text-muted-foreground">You&apos;re signed in as <span className="break-all font-medium text-foreground">{otherAddress}</span>, not the invited address. You can accept, and {from} then confirms that it&apos;s you.</p> : null}
      {error ? <AuthNotice message={error} /> : null}
      <Button className="w-full" loading={busy === "yes"} disabled={busy !== null} onClick={() => void answer(true)}>Accept</Button>
      {otherAddress ? null : <Button variant="outline" className="w-full" loading={busy === "no"} disabled={busy !== null} onClick={() => void answer(false)}>Decline</Button>}
    </div>
  );
}
