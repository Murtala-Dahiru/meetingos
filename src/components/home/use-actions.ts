"use client";

import * as React from "react";
import { setRsvpAction } from "@/app/(app)/calendar/actions";
import { useHome } from "@/components/home/use-home";
import { useToast } from "@/components/ui/toast";
import type { PartName } from "@/lib/home/model";

/**
 * Everything that can be settled on Home. Each change goes to the module that
 * owns the record, which checks again who may make it. An entry is dimmed
 * while that runs and leaves once it is saved, before the list is read again.
 */

export type CommitmentChange = "complete" | "accept" | "reopen" | "confirm" | "dismiss" | "snooze" | "reschedule" | "approve" | "reject";

const OFFLINE = "That didn’t get through. Check your connection and try again.";

async function send(key: string, change: object): Promise<{ ok: boolean; message?: string }> {
  const response = await fetch(`/api/home/priorities/${encodeURIComponent(key)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
  return (await response.json()) as { ok: boolean; message?: string };
}

export function useHomeActions() {
  const { refresh } = useHome();
  const { toast } = useToast();
  const [busy, setBusy] = React.useState<ReadonlySet<string>>(new Set());
  /** Settled a moment ago, while the lists still hold them. */
  const [gone, setGone] = React.useState<ReadonlySet<string>>(new Set());

  const settle = React.useCallback(
    async (key: string, work: () => Promise<{ ok: boolean; message?: string }>, parts: readonly PartName[], leaves = true): Promise<boolean> => {
      const without = (current: ReadonlySet<string>) => new Set([...current].filter((item) => item !== key));
      setBusy((current) => new Set(current).add(key));
      const result = await work().catch(() => ({ ok: false, message: OFFLINE }));
      if (!result.ok) toast({ title: "Nothing was changed", description: result.message ?? OFFLINE, variant: "danger" });
      else if (leaves) setGone((current) => new Set(current).add(key));
      // Also after a refusal: the record is not what the page thought it was.
      await refresh(parts);
      setBusy(without);
      setGone(without);
      return result.ok;
    },
    [refresh, toast],
  );

  const change = React.useCallback(
    (key: string, action: CommitmentChange, extra: { dueAt?: string; snoozeUntil?: string } = {}) =>
      settle(
        key,
        () => send(key, { action, ...extra }),
        ["focus", "insights"],
        // A new date or a yes leaves the commitment open.
        action !== "reschedule" && action !== "accept" && action !== "confirm",
      ),
    [settle],
  );

  const complete = React.useCallback(
    async (key: string, title: string) => {
      const ok = await change(key, "complete");
      if (!ok) return false;
      toast({
        title: "Done",
        description: title,
        variant: "success",
        // A follow-up is opened again in the Inbox; actions can be right here.
        ...(key.startsWith("meeting-action:") ? { action: { label: "Undo", onClick: () => void change(key, "reopen") } } : {}),
      });
      return true;
    },
    [change, toast],
  );

  const answer = React.useCallback(
    async (key: string, eventId: string, title: string, response: "accepted" | "tentative" | "declined") => {
      const ok = await settle(key, () => setRsvpAction(eventId, response), ["day", "focus", "insights"]);
      if (ok) toast({ title: { accepted: "You’re going", tentative: "Answered maybe", declined: "Declined" }[response], description: title, variant: "success" });
    },
    [settle, toast],
  );

  const approveBooking = React.useCallback(
    async (key: string, title: string) => {
      const ok = await settle(key, () => send(key, { action: "approve" }), ["day", "focus", "insights"]);
      if (ok) toast({ title: "Booking confirmed", description: title, variant: "success" });
    },
    [settle, toast],
  );

  return { busy, gone, change, complete, answer, approveBooking };
}
export type HomeActions = ReturnType<typeof useHomeActions>;
