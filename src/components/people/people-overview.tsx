"use client";

import * as React from "react";
import Link from "next/link";
import { Building2, CalendarClock, CheckCircle2, Copy, GitBranch, ListChecks, TrendingUp, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import type { PeopleOverview } from "@/lib/server/people/directory";
import { ContactAvatar, formatDateTime, relativeDay } from "./shared";

/**
 * People Overview — real signals only: recent contacts, upcoming relationship
 * meetings, pending follow-ups, important activity, recently added people,
 * frequently contacted (where message counts make it reliable). No invented
 * relationship scores.
 */
export function PeopleOverview({
  overview,
  onAddContact,
}: {
  overview: PeopleOverview;
  onAddContact: () => void;
}) {
  return (
    <div className="space-y-6">
      {/* Stat strip — counts only, no vanity metrics */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatCard icon={Users} label="People" value={overview.totalPeople} href="/people?tab=directory" />
        <StatCard icon={Building2} label="Organizations" value={overview.organizations} href="/people?tab=organizations" />
        <StatCard icon={ListChecks} label="Open follow-ups" value={overview.openFollowUps} href="/people?tab=follow-ups" />
        <StatCard
          icon={Copy}
          label="Duplicates to review"
          value={overview.duplicates}
          href="/people?tab=duplicates"
          accent={overview.duplicates > 0 ? "amber" : undefined}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Upcoming meetings */}
        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <CalendarClock className="size-4 text-muted-foreground" aria-hidden="true" />
              Upcoming meetings with people
            </h2>
            <ul className="mt-3 space-y-3">
              {overview.upcomingMeetings.length === 0 ? (
                <li className="text-sm text-muted-foreground">Nothing scheduled — meetings with your contacts will appear here.</li>
              ) : (
                overview.upcomingMeetings.map((meeting) => (
                  <li key={meeting.id} className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-xs font-medium text-brand-700">{relativeDay(meeting.startUtc)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{meeting.title}</p>
                      <p className="truncate text-xs text-subtle-foreground">
                        {formatDateTime(meeting.startUtc)}
                        {meeting.contactName ? ` · with ${meeting.contactName}` : ""}
                      </p>
                    </div>
                  </li>
                ))
              )}
            </ul>
          </CardContent>
        </Card>

        {/* Pending follow-ups */}
        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <ListChecks className="size-4 text-muted-foreground" aria-hidden="true" />
              Pending follow-ups
            </h2>
            <ul className="mt-3 space-y-3">
              {overview.pendingFollowUps.length === 0 ? (
                <li className="text-sm text-muted-foreground">
                  No open follow-ups. Add one from any contact profile — it flows into Home too.
                </li>
              ) : (
                overview.pendingFollowUps.map((followUp) => {
                  const overdue = followUp.dueAt != null && new Date(followUp.dueAt) < new Date();
                  return (
                    <li key={followUp.id} className="flex items-center gap-3">
                      <CheckCircle2 className={cn("size-4 shrink-0", overdue ? "text-danger-500" : "text-muted-foreground")} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">{followUp.title}</p>
                        <p className="truncate text-xs text-subtle-foreground">
                          {followUp.contactName ? `${followUp.contactName} · ` : ""}
                          {followUp.dueAt ? (overdue ? `overdue, was ${relativeDay(followUp.dueAt)}` : `due ${relativeDay(followUp.dueAt)}`) : "no due date"}
                        </p>
                      </div>
                      {followUp.contactId ? (
                        <Link
                          href={`/people/${followUp.contactId}?tab=commitments`}
                          className="shrink-0 text-xs font-medium text-brand-700 hover:underline"
                        >
                          Open
                        </Link>
                      ) : null}
                    </li>
                  );
                })
              )}
            </ul>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Recently contacted */}
        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <TrendingUp className="size-4 text-muted-foreground" aria-hidden="true" />
              Recently contacted
            </h2>
            <MiniContactList contacts={overview.recentlyContacted} emptyLabel="No recorded interactions yet." />
          </CardContent>
        </Card>

        {/* Recently added */}
        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <UserPlus className="size-4 text-muted-foreground" aria-hidden="true" />
              Recently added
            </h2>
            <MiniContactList contacts={overview.recentlyAdded} emptyLabel="Contacts appear here as they are added." />
          </CardContent>
        </Card>

        {/* Frequently contacted — only where counts are real */}
        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <GitBranch className="size-4 text-muted-foreground" aria-hidden="true" />
              Frequently contacted
            </h2>
            {overview.frequentlyContacted.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Based on real message volume (last 90 days) — appears once there is enough history.
              </p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {overview.frequentlyContacted.map((entry) => (
                  <li key={entry.contactId} className="flex items-center justify-between gap-2 text-sm">
                    <Link href={`/people/${entry.contactId}`} className="truncate font-medium text-foreground hover:text-brand-700">
                      {entry.name}
                    </Link>
                    <span className="shrink-0 text-xs text-subtle-foreground">{entry.count} messages</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent relationship activity */}
      <Card>
        <CardContent className="pt-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <GitBranch className="size-4 text-muted-foreground" aria-hidden="true" />
            Recent relationship activity
          </h2>
          {overview.recentActivity.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              Decisions and actions from your recent meetings will surface here as they involve people you know.
            </p>
          ) : (
            <ul className="mt-3 divide-y">
              {overview.recentActivity.map((entry, index) => (
                <li key={`${entry.meetingId}-${entry.kind}-${index}`} className="flex items-center gap-3 py-2.5">
                  <span
                    className={cn(
                      "inline-flex shrink-0 rounded-full border px-2 py-0 text-2xs font-medium",
                      entry.kind === "decision"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-brand-100 bg-brand-50 text-brand-700",
                    )}
                  >
                    {entry.kind === "decision" ? "Decision" : "Action"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-foreground">{entry.title}</p>
                    <p className="truncate text-xs text-subtle-foreground">
                      {entry.meetingTitle}
                      {entry.contactName ? ` · ${entry.contactName}` : ""} · {relativeDay(entry.at)}
                    </p>
                  </div>
                  <Link href={`/meetings/${entry.meetingId}`} className="shrink-0 text-xs font-medium text-brand-700 hover:underline">
                    Open
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {overview.totalPeople === 0 && (
        <EmptyState
          icon={Users}
          title="Start building your network"
          description="People appear automatically as you exchange emails and schedule meetings — or add someone yourself."
          actions={
            <Button size="sm" onClick={onAddContact}>
              <UserPlus aria-hidden="true" />
              Add a contact
            </Button>
          }
        />
      )}
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  href,
  accent,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  href?: string;
  accent?: "amber";
}) {
  const body = (
    <CardContent className="pt-5">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Icon className="size-3.5" aria-hidden="true" />
        {label}
      </div>
      <p className={cn("mt-1.5 text-2xl font-semibold tabular-nums", accent === "amber" && value > 0 ? "text-amber-700" : "text-foreground")}>
        {value}
      </p>
    </CardContent>
  );
  return href ? (
    <Link href={href} className="rounded-xl transition-colors hover:border-brand-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 [&>div]:h-full">
      <Card className="h-full">{body}</Card>
    </Link>
  ) : (
    <Card>{body}</Card>
  );
}

function MiniContactList({
  contacts,
  emptyLabel,
}: {
  contacts: PeopleOverview["recentlyContacted"];
  emptyLabel: string;
}) {
  if (contacts.length === 0) {
    return <p className="mt-3 text-sm text-muted-foreground">{emptyLabel}</p>;
  }
  return (
    <ul className="mt-3 space-y-2.5">
      {contacts.map((contact) => (
        <li key={contact.id}>
          <Link
            href={`/people/${contact.id}`}
            className="flex items-center gap-2.5 rounded-lg p-1 -mx-1 transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
          >
            <ContactAvatar name={contact.name} token={contact.avatarToken} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-foreground">{contact.name}</span>
              <span className="block truncate text-xs text-subtle-foreground">
                {contact.organization ?? contact.emailAddress}
              </span>
            </span>
            {contact.lastInteractionAt ? (
              <span className="shrink-0 text-xs text-subtle-foreground">{relativeDay(contact.lastInteractionAt)}</span>
            ) : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}
