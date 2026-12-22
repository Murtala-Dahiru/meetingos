"use client";

import Link from "next/link";
import { ArrowUpRight, CalendarDays, Gavel, Mail, MessagesSquare, Repeat, Video } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import type { ContactMeetingEntry, ContactConversationEntry, ContactContextEntry } from "@/lib/server/people/profile";
import { formatDateTime, relativeDay } from "./shared";

/**
 * Profile Meetings / Conversations / Shared-context tabs. Every entry links
 * to its source module — no second reader, no second meeting memory: the
 * Meeting Passport stays the single record (Part 9).
 */

export function ProfileMeetingsTab({ meetings, contactName }: { meetings: ContactMeetingEntry[]; contactName: string }) {
  if (meetings.length === 0) {
    return (
      <EmptyState
        icon={Video}
        title="No meetings together yet"
        description={`Meetings you schedule with ${contactName} — or where they're invited — will appear here with their decisions and actions.`}
      />
    );
  }
  const upcoming = meetings.filter((m) => m.status === "scheduled");
  const past = meetings.filter((m) => m.status !== "scheduled");
  return (
    <div className="space-y-6">
      {upcoming.length > 0 && (
        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" />
              Upcoming
            </h2>
            <ul className="mt-3 divide-y">
              {upcoming.map((meeting) => (
                <MeetingRow key={meeting.meetingRecordId} meeting={meeting} />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="pt-5">
          <h2 className="text-sm font-semibold text-foreground">{upcoming.length > 0 ? "Past" : "Meetings together"}</h2>
          <ul className="mt-3 divide-y">
            {past.map((meeting) => (
              <MeetingRow key={meeting.meetingRecordId} meeting={meeting} />
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function MeetingRow({ meeting }: { meeting: ContactMeetingEntry }) {
  const statusTone =
    meeting.status === "completed"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : meeting.status === "cancelled"
        ? "border-border bg-surface text-muted-foreground"
        : "border-brand-200 bg-brand-50 text-brand-700";
  return (
    <li className="flex items-center gap-3 py-3">
      <span className={cn("shrink-0 rounded-full border px-2 py-0 text-2xs font-medium", statusTone)}>
        {meeting.status === "scheduled" ? "Upcoming" : meeting.status === "completed" ? "Completed" : meeting.status}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">{meeting.title}</p>
        <p className="truncate text-xs text-subtle-foreground">
          {meeting.whenUtc ? formatDateTime(meeting.whenUtc) : "no time set"}
          {meeting.seriesTitle ? " · series: " : ""}
          {meeting.seriesTitle ? (
            <span className="inline-flex items-center gap-0.5">
              <Repeat className="inline size-3" aria-hidden="true" />
              {meeting.seriesTitle}
            </span>
          ) : null}
          {meeting.decisionCount + meeting.actionCount > 0
            ? ` · ${meeting.decisionCount} decision${meeting.decisionCount === 1 ? "" : "s"}, ${meeting.actionCount} action${meeting.actionCount === 1 ? "" : "s"}`
            : ""}
        </p>
      </div>
      {meeting.meetingRecordId ? (
        <Link
          href={`/meetings/${meeting.meetingRecordId}`}
          className="shrink-0 text-xs font-medium text-brand-700 hover:underline"
        >
          Open Passport →
        </Link>
      ) : null}
    </li>
  );
}

/* ─── Conversations ─────────────────────────────────────────────────────── */

export function ProfileConversationsTab({
  conversations,
  contactName,
}: {
  conversations: ContactConversationEntry[];
  contactName: string;
}) {
  if (conversations.length === 0) {
    return (
      <EmptyState
        icon={Mail}
        title="No conversations yet"
        description={`Email threads with ${contactName} open here — in the Inbox itself, not a copy.`}
      />
    );
  }
  return (
    <Card>
      <CardContent className="pt-2">
        <ul className="divide-y">
          {conversations.map((conversation) => (
            <li key={conversation.id}>
              <Link
                href={`/inbox?c=${conversation.id}`}
                className="flex items-center gap-3 rounded-lg py-3 transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
              >
                <Mail
                  className={cn("size-4 shrink-0", conversation.isRead ? "text-muted-foreground" : "text-brand-600")}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <p className={cn("truncate text-sm", conversation.isRead ? "text-foreground" : "font-semibold text-foreground")}>
                    {conversation.subject || "(no subject)"}
                    {conversation.isStarred ? <span className="ml-1.5 text-amber-500">★</span> : null}
                  </p>
                  <p className="truncate text-xs text-subtle-foreground">
                    {conversation.senderName} · {conversation.messageCount} message
                    {conversation.messageCount === 1 ? "" : "s"} · {relativeDay(conversation.lastMessageAt)}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">{conversation.snippet}</p>
                </div>
                <ArrowUpRight className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
        <p className="py-3 text-xs text-subtle-foreground">
          Threads appear with the permissions of your connected accounts — only conversations you can already see.
        </p>
      </CardContent>
    </Card>
  );
}

/* ─── Shared context ────────────────────────────────────────────────────── */

export function ProfileContextTab({ context }: { context: ContactContextEntry[] }) {
  if (context.length === 0) {
    return (
      <EmptyState
        icon={Gavel}
        title="No shared context yet"
        description="Confirmed decisions, documents and shared notes from meetings with this person will collect here."
      />
    );
  }
  const kindMeta = {
    decision: { label: "Decision", classes: "border-emerald-200 bg-emerald-50 text-emerald-700", icon: Gavel },
    document: { label: "Document", classes: "border-slate-300 bg-slate-100 text-slate-700", icon: MessagesSquare },
    note: { label: "Shared notes", classes: "border-border bg-surface text-muted-foreground", icon: MessagesSquare },
  } as const;
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Confirmed facts from your meetings together — every entry is a link to the canonical record, nothing duplicated.
      </p>
      <Card>
        <CardContent className="pt-2">
          <ul className="divide-y">
            {context.map((entry, index) => {
              const meta = kindMeta[entry.kind];
              return (
                <li key={`${entry.kind}-${entry.at}-${index}`} className="flex items-start gap-3 py-3">
                  <span className={cn("shrink-0 rounded-full border px-2 py-0 text-2xs font-medium", meta.classes)}>
                    {meta.label}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">{entry.title}</p>
                    {entry.detail ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{entry.detail}</p> : null}
                    <p className="mt-1 text-2xs text-subtle-foreground">
                      {entry.meetingTitle ?? "—"} · {relativeDay(entry.at)}
                    </p>
                  </div>
                  {entry.meetingRecordId ? (
                    <Link
                      href={`/meetings/${entry.meetingRecordId}`}
                      className="shrink-0 text-xs font-medium text-brand-700 hover:underline"
                    >
                      Open →
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
