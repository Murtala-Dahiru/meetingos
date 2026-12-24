"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Opens a finished meeting again (hosts only, checked on the server). */
export function ReopenRoomButton({ meetingId }: { meetingId: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function reopen() {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/meetings/${meetingId}/host`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reopen" }),
    }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
    if (data?.ok) return router.push(`/meetings/join/${meetingId}`);
    setBusy(false);
    setError(data?.message ?? "The room couldn't be opened. Try again.");
  }
  return (
    <div className="shrink-0">
      <Button variant="outline" onClick={() => void reopen()} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Video aria-hidden="true" />}
        Reopen room
      </Button>
      {error ? <p role="alert" className="mt-1 text-caption text-danger-700">{error}</p> : null}
    </div>
  );
}
