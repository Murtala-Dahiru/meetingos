"use client";

import * as React from "react";
import Link from "next/link";
import { disconnectZoomAction } from "@/app/(app)/calendar/scheduling/actions";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SectionHeader } from "./section-header";
import type { SchedulingData } from "./types";
import { useSave } from "./use-save";

const RESULTS: Record<string, { text: string; good?: boolean }> = {
  connected: { text: "Zoom is connected. Choose Zoom as the video of a booking link to use it.", good: true },
  denied: { text: "Access wasn't granted, so nothing was connected." },
  expired: { text: "That took too long. Start connecting again." },
  permissions: { text: "Zoom didn't grant everything that is needed to manage meetings. Connect again and accept the requested access." },
  failed: { text: "Zoom couldn't be connected. Try again in a moment." },
};

export function ConnectionsSection({ data, result }: { data: SchedulingData; result: string | null }) {
  const { zoom, accounts, calendars, preferences } = data;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [leaving, setLeaving] = React.useState(false);
  const { save, saving } = useSave();
  const outcome = result ? RESULTS[result] : undefined;
  const target = calendars.find((item) => item.id === preferences.defaultCalendarId);

  async function connect() {
    setBusy(true);
    setError(null);
    const answer = await fetch("/api/conferencing/zoom/start", { method: "POST" })
      .then((response) => response.json() as Promise<{ ok: true; url: string } | { ok: false; message: string }>)
      .catch(() => ({ ok: false as const, message: "Couldn't reach MeetingOS. Check your connection and try again." }));
    if (answer.ok) return window.location.assign(answer.url);
    setBusy(false);
    setError(answer.message);
  }

  return (
    <div className="space-y-10">
      <section aria-labelledby="calendars-title">
        <SectionHeader
          id="calendars-title"
          title="Calendars"
          description="Events in these calendars block your booking times."
          action={
            <Link href="/calendar" className={buttonVariants({ variant: "outline", size: "sm" })}>
              Manage in Calendar
            </Link>
          }
        />
        {accounts.length === 0 ? (
          <p className="border-y py-5 text-body text-muted-foreground">No calendar is connected. Only events in MeetingOS block your booking times.</p>
        ) : (
          <ul className="divide-y border-y">
            {accounts.map((account) => (
              <li key={account.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body font-medium">{account.emailAddress}</p>
                  <p className="text-caption text-muted-foreground">
                    {account.provider === "google" ? "Google Calendar" : account.provider === "outlook" ? "Outlook Calendar" : "Sample calendar"}
                    {account.lastSyncError ? `, ${account.lastSyncError}` : ""}
                  </p>
                </div>
                <Badge variant={account.status === "connected" ? "success" : "warning"}>{account.status === "connected" ? "Connected" : "Needs attention"}</Badge>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-caption text-muted-foreground">
          {target ? `New bookings are written to ${target.label}.` : "New bookings stay in MeetingOS. Choose a connected calendar under Preferences to write them there too."}
        </p>
      </section>

      <section aria-labelledby="video-title">
        <SectionHeader id="video-title" title="Video" description="Each booking gets its own link from your account." />
        {outcome ? (
          <p role="status" className={outcome.good ? "mb-3 rounded-lg border border-success-200 bg-success-50 px-3 py-2.5 text-body text-success-700" : "mb-3 rounded-lg border border-warning-200 bg-warning-50 px-3 py-2.5 text-body text-warning-700"}>
            {outcome.text}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3 border-y py-3.5">
          <div className="min-w-0 flex-1 basis-52">
            <p className="text-body font-medium">Zoom</p>
            <p className="text-caption text-muted-foreground">
              {zoom.status === "connected"
                ? zoom.emailAddress
                : zoom.status === "needs-reconnect"
                  ? "Zoom ended this connection. New bookings wait for their link until you reconnect."
                  : zoom.available
                    ? "Creates, moves and cancels Zoom meetings with your bookings."
                    : "Not set up on this server. An administrator has to add a Zoom app first."}
            </p>
          </div>
          {zoom.status === "none" && !zoom.available ? (
            <Badge>Not set up</Badge>
          ) : (
            <div className="flex gap-2">
              {zoom.status === "connected" ? <Badge variant="success" className="self-center">Connected</Badge> : null}
              {zoom.status !== "none" ? (
                <Button size="sm" variant="ghost" onClick={() => setLeaving(true)}>
                  Disconnect
                </Button>
              ) : null}
              {zoom.status !== "connected" ? (
                <Button size="sm" loading={busy} onClick={() => void connect()}>
                  {zoom.status === "none" ? "Connect Zoom" : "Reconnect"}
                </Button>
              ) : null}
            </div>
          )}
        </div>
        {error ? (
          <p role="alert" className="mt-3 text-body text-danger-700">
            {error}
          </p>
        ) : null}
      </section>

      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title="Disconnect Zoom?"
        description="Meetings already made keep their links. MeetingOS can no longer move or cancel them in Zoom, and new Zoom bookings wait for a link."
        confirmLabel="Disconnect"
        tone="danger"
        loading={saving}
        onConfirm={async () => {
          await save(disconnectZoomAction, "Zoom disconnected");
          setLeaving(false);
        }}
      />
    </div>
  );
}
