"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ChevronLeft, ChevronRight, MoreHorizontal, Plus, RefreshCw, Settings2, Unlink2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { addMonths, monthDays, weekStart } from "@/lib/calendar/layout";
import type { CalendarListEntry } from "@/lib/calendar/model";
import { dayKeyInZone } from "@/lib/calendar/tz";
import type { CalendarAccountView } from "@/lib/server/calendar/queries";
import type { CalendarSettings, SyncIssue } from "@/lib/server/calendar/workspace";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { colorStyle, dayText, relativeTime } from "./format";

export const INTERNAL = "internal";
const COLORS = [
  ["brand", "Cobalt"],
  ["chart-1", "Color 1"],
  ["chart-2", "Color 2"],
  ["chart-3", "Color 3"],
  ["chart-4", "Color 4"],
  ["chart-5", "Color 5"],
  ["chart-6", "Color 6"],
] as const;

export interface SidebarProps {
  anchor: string;
  shownDays: string[];
  zone: string;
  weekStartsOn: 0 | 1;
  now: Date;
  daysWithEvents: Set<string>;
  calendars: CalendarListEntry[];
  accounts: CalendarAccountView[];
  issues: SyncIssue[];
  settings: CalendarSettings;
  hidden: Set<string>;
  busy: string | null;
  onPickDay: (dayKey: string) => void;
  onToggle: (calendar: CalendarListEntry) => void;
  onColor: (calendar: CalendarListEntry, color: string) => void;
  onConnect: (provider: "google" | "outlook" | "dev", accountId?: string) => void;
  onSync: (accountId: string) => void;
  onDisconnect: (account: CalendarAccountView) => void;
  onIssue: (eventId: string) => void;
}

export function Sidebar(props: SidebarProps) {
  const { calendars, accounts, issues, settings, hidden, now, busy } = props;
  const offered = settings.providers.filter((provider) => provider.id !== "dev" || !accounts.some((account) => account.provider === "dev"));
  return (
    <div className="flex min-h-full flex-col max-lg:min-h-0 max-lg:flex-1">
      <MiniMonth {...props} />

      {issues.length ? (
        <section aria-label="Changes not saved to a connected calendar" className="mx-3 mb-4 rounded-lg border border-warning-200 bg-warning-50 p-3">
          <h2 className="flex items-center gap-2 text-caption font-medium text-warning-700">
            <AlertTriangle className="size-3.5" aria-hidden="true" />
            {issues.length === 1 ? "1 change needs attention" : `${issues.length} changes need attention`}
          </h2>
          <ul className="mt-1.5">
            {issues.slice(0, 4).map((issue) => (
              <li key={issue.eventId}>
                <button
                  type="button"
                  onClick={() => props.onIssue(issue.eventId)}
                  className="block w-full truncate rounded py-0.5 text-left text-caption text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                >
                  {issue.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-label="Calendars" className="border-t px-3 py-4">
        <h2 className="px-1 text-caption font-medium text-subtle-foreground">Calendars</h2>
        <ul className="mt-1.5">
          {calendars
            .filter((calendar) => calendar.id === null)
            .map((calendar) => (
              <CalendarRow key={INTERNAL} calendar={calendar} shown={!hidden.has(INTERNAL)} onToggle={() => props.onToggle(calendar)} />
            ))}
        </ul>
        {accounts.map((account) => {
          const broken = account.status === "needs-reconnect" || account.status === "error";
          return (
            <div key={account.id} className="mt-3">
              <div className="flex items-center gap-1 pl-1">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-caption font-medium">{account.isDevelopment ? "Sample calendar" : account.emailAddress}</span>
                  <span className={cn("block truncate text-2xs", broken ? "text-danger-700" : "text-subtle-foreground")}>
                    {account.status === "needs-reconnect"
                      ? "Access ended. Reconnect to update."
                      : account.status === "error"
                        ? (account.lastSyncError ?? "Last update failed")
                        : account.lastSyncAt
                          ? `Updated ${relativeTime(account.lastSyncAt, now.getTime())}`
                          : "Reading for the first time"}
                  </span>
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-xs" loading={busy === account.id} aria-label={`Options for ${account.emailAddress}`}>
                      {busy === account.id ? null : <MoreHorizontal aria-hidden="true" />}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {account.status === "needs-reconnect" && account.provider !== "dev" ? (
                      <DropdownMenuItem onSelect={() => props.onConnect(account.provider, account.id)}>
                        <RefreshCw aria-hidden="true" /> Reconnect
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onSelect={() => props.onSync(account.id)}>
                        <RefreshCw aria-hidden="true" /> Update now
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => props.onDisconnect(account)}>
                      <Unlink2 aria-hidden="true" /> Disconnect
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <ul className="mt-1">
                {calendars
                  .filter((calendar) => calendar.accountId === account.id)
                  .map((calendar) => (
                    <CalendarRow
                      key={calendar.id}
                      calendar={calendar}
                      shown={!hidden.has(calendar.id!)}
                      onToggle={() => props.onToggle(calendar)}
                      onColor={(color) => props.onColor(calendar, color)}
                    />
                  ))}
              </ul>
            </div>
          );
        })}
      </section>

      <section aria-label="Connect a calendar" className="border-t px-3 py-4">
        <h2 className="px-1 text-caption font-medium text-subtle-foreground">Connect</h2>
        <ul className="mt-1.5 space-y-0.5">
          {offered.map((provider) => (
            <li key={provider.id}>
              <button
                type="button"
                disabled={!provider.available || busy === provider.id}
                onClick={() => props.onConnect(provider.id)}
                className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left text-[13px] hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 disabled:cursor-default disabled:hover:bg-transparent"
              >
                <Plus className={cn("size-3.5 shrink-0 text-subtle-foreground", !provider.available && "opacity-40")} aria-hidden="true" />
                <span className={cn("flex-1 truncate", !provider.available && "text-muted-foreground")}>{provider.label}</span>
                {provider.available ? null : <span className="text-2xs text-subtle-foreground">Not set up</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <Link
        href={routes.settings.scheduling}
        className="mt-auto flex items-center gap-2 border-t px-4 py-3 text-[13px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60"
      >
        <Settings2 className="size-4" aria-hidden="true" /> Scheduling and booking links
      </Link>
    </div>
  );
}

function CalendarRow({
  calendar,
  shown,
  onToggle,
  onColor,
}: {
  calendar: CalendarListEntry;
  shown: boolean;
  onToggle: () => void;
  onColor?: (color: string) => void;
}) {
  return (
    <li className="group flex items-center rounded-md hover:bg-surface-strong" style={colorStyle(calendar.colorToken)}>
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-1 py-1.5 text-[13px]">
        <input
          type="checkbox"
          checked={shown}
          onChange={onToggle}
          className="size-3.5 shrink-0 cursor-pointer appearance-none rounded-[4px] border-2 border-[var(--c)] checked:bg-[var(--c)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-1 focus-visible:ring-offset-background"
        />
        <span className={cn("truncate", !shown && "text-subtle-foreground")}>{calendar.displayName}</span>
        {calendar.id && !calendar.isWritable ? <span className="shrink-0 text-2xs text-subtle-foreground">View only</span> : null}
      </label>
      {onColor ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Color of ${calendar.displayName}`}
              className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
            >
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Color</DropdownMenuLabel>
            {COLORS.map(([token, name]) => (
              <DropdownMenuCheckboxItem key={token} checked={calendar.colorToken === token} onCheckedChange={() => onColor(token)}>
                <span className="size-3 rounded-full bg-[var(--c)]" style={colorStyle(token)} aria-hidden="true" /> {name}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </li>
  );
}

function MiniMonth({ anchor, shownDays, zone, weekStartsOn, now, daysWithEvents, onPickDay }: SidebarProps) {
  const [month, setMonth] = React.useState(anchor.slice(0, 7));
  const [seen, setSeen] = React.useState(anchor);
  // Follow the calendar when it moves, but browsing here doesn't move it.
  if (seen !== anchor) {
    setSeen(anchor);
    setMonth(anchor.slice(0, 7));
  }
  const first = `${month}-01`;
  const days = monthDays(first, weekStartsOn);
  const today = dayKeyInZone(now, zone);
  const header = Array.from({ length: 7 }, (_, index) => days[index]!);
  const shown = new Set(shownDays.length > 7 ? [anchor] : shownDays);
  return (
    <section aria-label="Month" className="px-3 pb-4 pt-3">
      <div className="flex items-center justify-between pl-1.5">
        <h2 className="text-[13px] font-semibold">{dayText(first, { month: "long", year: "numeric" })}</h2>
        <div>
          <Button variant="ghost" size="icon-xs" aria-label="Previous month" onClick={() => setMonth(addMonths(first, -1).slice(0, 7))}>
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="Next month" onClick={() => setMonth(addMonths(first, 1).slice(0, 7))}>
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="mt-1.5 grid grid-cols-7 text-center">
        {header.map((day) => (
          <span key={day} aria-hidden="true" className="pb-1 text-2xs text-subtle-foreground">
            {dayText(day, { weekday: "narrow" })}
          </span>
        ))}
        {days.map((day) => (
          <button
            key={day}
            type="button"
            onClick={() => onPickDay(day)}
            aria-label={dayText(day, { weekday: "long", month: "long", day: "numeric" })}
            aria-current={day === today ? "date" : undefined}
            aria-pressed={shown.has(day)}
            className={cn(
              "relative flex h-7 items-center justify-center text-caption tabular-nums hover:bg-surface-strong focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
              shown.has(day) ? "bg-surface-strong" : "rounded-md",
              shown.has(day) && (day === shownDays[0] || shown.size === 1 || day === weekStart(day, weekStartsOn)) && "rounded-l-md",
              shown.has(day) && (day === shownDays[shownDays.length - 1] || shown.size === 1) && "rounded-r-md",
              day.slice(0, 7) !== month ? "text-subtle-foreground" : "text-foreground",
              day === today && "font-semibold text-brand-700",
            )}
          >
            {Number(day.slice(8))}
            {daysWithEvents.has(day) ? <span aria-hidden="true" className="absolute bottom-0.5 size-[3px] rounded-full bg-current opacity-60" /> : null}
          </button>
        ))}
      </div>
    </section>
  );
}
