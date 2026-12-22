"use client";

/** Guest RSVP response form — three buttons, one signed request. */

import * as React from "react";
import { Check, Clock, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export function RsvpForm({
  participantId,
  token,
  initialResponse,
}: {
  participantId: string;
  token: string;
  initialResponse: "accepted" | "declined" | "tentative" | null;
}) {
  const [busy, setBusy] = React.useState<"accepted" | "declined" | "tentative" | null>(null);
  const [response, setResponse] = React.useState(initialResponse);
  const [error, setError] = React.useState<string | null>(null);

  async function respond(value: "accepted" | "declined" | "tentative") {
    setBusy(value);
    setError(null);
    try {
      const result = await fetch(`/api/rsvp/${participantId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response: value, token }),
      });
      const data = (await result.json()) as { ok: boolean; message?: string };
      if (!data.ok) throw new Error(data.message ?? "Could not save your response.");
      setResponse(value);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save your response.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <p className="text-sm font-medium text-foreground">Will you attend?</p>
      <div className="mt-3 flex flex-wrap gap-2.5">
        {(
          [
            { value: "accepted", label: "Going", icon: Check },
            { value: "tentative", label: "Maybe", icon: Clock },
            { value: "declined", label: "Not going", icon: X },
          ] as const
        ).map((option) => (
          <Button
            key={option.value}
            variant={response === option.value ? "primary" : "outline"}
            size="sm"
            disabled={busy !== null}
            onClick={() => void respond(option.value)}
          >
            <option.icon aria-hidden="true" />
            {busy === option.value ? "Saving…" : option.label}
          </Button>
        ))}
      </div>
      {response ? (
        <p className="mt-3 text-xs text-subtle-foreground">Your response is saved — the organizer sees it instantly.</p>
      ) : null}
      {error ? <p className="mt-3 text-sm text-danger-600">{error}</p> : null}
    </div>
  );
}
