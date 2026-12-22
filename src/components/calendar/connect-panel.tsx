"use client";

/**
 * Calendar connect panel — the Development Calendar (fully functional local
 * provider with labeled sample data) plus Google/Outlook, which show their
 * exact configuration blocker until credentials exist. Sync health, last
 * sync, and pending push issues are surfaced honestly.
 */

import { CalendarDays, CheckCircle2, CloudOff, Link2, Loader2, RefreshCw, Unlink2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import type { CalendarListEntry } from "@/lib/calendar/model";
import { cn } from "@/lib/utils";

export interface SyncIssueView {
  id: string;
  eventId: string;
  eventTitle: string;
  provider?: string;
  status?: string;
  lastError?: string | null;
}

export function ConnectPanel({
  calendars,
  syncIssues,
  displayTimeZone,
  connectDev,
  connectProvider,
  disconnect,
  syncNow,
  retryIssue,
  toggleVisibility,
  busy,
}: {
  calendars: CalendarListEntry[];
  syncIssues: SyncIssueView[];
  displayTimeZone: string;
  connectDev: () => Promise<{ ok: boolean; message?: string }>;
  connectProvider: (provider: "google" | "outlook") => Promise<{ ok: boolean; message?: string }>;
  disconnect: (accountId: string) => Promise<{ ok: boolean; message?: string }>;
  syncNow: (accountId: string) => Promise<{ ok: boolean; message?: string }>;
  retryIssue: (eventId: string) => Promise<{ ok: boolean; message?: string }>;
  toggleVisibility: (calendarId: string, isHidden: boolean) => void;
  busy: string | null;
}) {
  const { toast } = useToast();
  const hasDev = calendars.some((calendar) => calendar.accountProvider === "dev");
  const googleConnected = calendars.some((calendar) => calendar.accountProvider === "google");
  const outlookConnected = calendars.some((calendar) => calendar.accountProvider === "outlook");

  async function run(action: () => Promise<{ ok: boolean; message?: string }>, successTitle: string) {
    const result = await action();
    if (result.ok) {
      toast({ title: successTitle, variant: "success" });
    } else {
      toast({ title: "Action failed", description: result.message ?? "Try again.", variant: "info" });
    }
  }

  return (
    <section className="rounded-2xl border bg-background" aria-label="Calendars and connections">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <CalendarDays className="size-4 text-subtle-foreground" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-foreground">Calendars</h2>
        <span className="ml-auto text-[11px] tabular-nums text-subtle-foreground">{displayTimeZone.replace(/_/g, " ")}</span>
      </div>

      <ul className="divide-y">
        {calendars.map((calendar) => (
          <li key={calendar.id ?? "internal"} className="flex items-center gap-3 px-4 py-3">
            <button
              type="button"
              onClick={() => (calendar.id ? toggleVisibility(calendar.id, !calendar.isHidden) : undefined)}
              disabled={!calendar.id}
              aria-pressed={!calendar.isHidden}
              aria-label={`${calendar.isHidden ? "Show" : "Hide"} ${calendar.displayName}`}
              className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors",
                calendar.isHidden ? "border-border-strong bg-background" : "border-brand-600 bg-brand-600",
                calendar.id && "hover:border-brand-500",
              )}
            >
              {!calendar.isHidden ? <CheckCircle2 className="size-3 text-white" aria-hidden="true" /> : null}
            </button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">{calendar.displayName}</p>
              <p className="truncate text-xs text-subtle-foreground">
                {calendar.accountName}
                {calendar.isDevelopment ? " · sample data" : ""}
                {calendar.lastSyncedAt
                  ? ` · synced ${new Date(calendar.lastSyncedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
                  : ""}
              </p>
            </div>
            {calendar.accountProvider !== "meetingos" ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Sync now"
                  disabled={busy === calendar.accountId}
                  onClick={() => void run(() => syncNow(calendar.accountId), "Calendar synced")}
                >
                  {busy === calendar.accountId ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Disconnect calendar"
                  onClick={() => void run(() => disconnect(calendar.accountId), "Calendar disconnected")}
                >
                  <Unlink2 aria-hidden="true" />
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>

      <div className="space-y-2 border-t px-4 py-3">
        {!hasDev ? (
          <Button variant="outline" size="sm" className="w-full" disabled={busy === "dev"} onClick={() => void run(connectDev, "Development calendar connected")}>
            {busy === "dev" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Link2 aria-hidden="true" />}
            Connect development calendar
          </Button>
        ) : null}
        {(
          [
            { provider: "google" as const, label: "Google Calendar", connected: googleConnected },
            { provider: "outlook" as const, label: "Outlook Calendar", connected: outlookConnected },
          ]
        ).map((target) => (
          <Button
            key={target.provider}
            variant="outline"
            size="sm"
            className="w-full"
            disabled={target.connected}
            onClick={() => void run(() => connectProvider(target.provider), `${target.label} connect started`)}
          >
            {target.connected ? <CheckCircle2 aria-hidden="true" /> : <CloudOff aria-hidden="true" />}
            {target.connected ? `${target.label} connected` : `Connect ${target.label}`}
          </Button>
        ))}
        <p className="text-[11px] leading-relaxed text-subtle-foreground">
          Google and Outlook need OAuth client credentials (GOOGLE_CALENDAR_CLIENT_ID/SECRET, OUTLOOK_CALENDAR_CLIENT_ID/SECRET)
          — until configured, the connect flow reports the exact blocker instead of pretending.
        </p>
      </div>

      {syncIssues.length > 0 ? (
        <div className="border-t bg-warning-50/60 px-4 py-3">
          <p className="text-xs font-semibold text-warning-700">
            {syncIssues.length} event{syncIssues.length === 1 ? "" : "s"} pending provider sync
          </p>
          <ul className="mt-2 space-y-1.5">
            {syncIssues.slice(0, 4).map((issue) => (
              <li key={issue.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="min-w-0 truncate text-warning-700">{issue.eventTitle}</span>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={busy === issue.eventId}
                  onClick={() => void run(() => retryIssue(issue.eventId), "Retrying sync")}
                >
                  {busy === issue.eventId ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                  Retry
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
