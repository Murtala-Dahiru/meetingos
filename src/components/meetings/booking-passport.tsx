"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LocalTime } from "@/components/ui/local-time";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import type { BookingPassport } from "@/lib/server/booking/passport";

/** What is known about a booked guest, and ideas for the meeting. Host only. */
export function BookingPassportPanel({ passport }: { passport: BookingPassport }) {
  const { guest, answers, previous, owedByHost, owedByGuest, suggested } = passport;
  return (
    <div className="space-y-5 text-[13px]">
      <div>
        <p className="font-medium text-foreground">
          {guest.contactId ? (
            <Link href={`/people/${guest.contactId}`} className="underline-offset-4 hover:underline">
              {guest.name}
            </Link>
          ) : (
            guest.name
          )}
        </p>
        <p className="break-all text-muted-foreground">{guest.email}</p>
        <p className="text-muted-foreground">
          Booked {passport.typeName}, in {guest.timeZone.split("/").pop()!.replace(/_/g, " ")} time
          {passport.status === "no-show" ? ". Marked as no-show" : ""}
        </p>
      </div>

      {answers.length ? (
        <dl className="space-y-2.5">
          {answers.map((item, index) => (
            <div key={index}>
              <dt className="text-muted-foreground">{item.label}</dt>
              <dd className="whitespace-pre-line break-words text-foreground">{item.answer}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div>
        <h3 className="mb-1 font-medium text-foreground">Earlier meetings</h3>
        {previous.length ? (
          <ul className="space-y-1">
            {previous.map((meeting) => (
              <li key={meeting.id} className="flex items-baseline justify-between gap-3">
                <Link href={`/meetings/${meeting.id}`} className="min-w-0 truncate underline-offset-4 hover:underline">
                  {meeting.title}
                </Link>
                {meeting.startUtc ? (
                  <span className="shrink-0 text-caption text-muted-foreground">
                    <LocalTime iso={meeting.startUtc} options={{ month: "short", day: "numeric", year: "numeric" }} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">None found. This looks like your first.</p>
        )}
      </div>

      <Owed title="You still owe" items={owedByHost} />
      <Owed title={`${guest.name.split(" ")[0]} still owes`} items={owedByGuest} />
      <Suggestions suggested={suggested} />
    </div>
  );
}

function Owed({ title, items }: { title: string; items: BookingPassport["owedByHost"] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="mb-1 font-medium text-foreground">{title}</h3>
      <ul className="space-y-1">
        {items.map((item, index) => (
          <li key={index} className="flex items-baseline justify-between gap-3">
            {item.href ? (
              <Link href={item.href} className="min-w-0 truncate underline-offset-4 hover:underline">
                {item.title}
              </Link>
            ) : (
              <span className="min-w-0 truncate">{item.title}</span>
            )}
            {item.overdue ? <span className="shrink-0 text-caption text-danger-700">Overdue</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Suggestions({ suggested }: { suggested: BookingPassport["suggested"] }) {
  const { state, mutate } = useWorkspace();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState(false);
  const planned = new Set(state.agenda.map((item) => item.title.trim().toLowerCase()));

  async function add(title: string) {
    setBusy(title);
    setError(false);
    const outcome = await mutate({ type: "agenda.add", title });
    setBusy(null);
    setError(!outcome.ok);
  }

  return (
    <div className="border-t pt-4">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="font-medium text-foreground">Ideas for this meeting</h3>
        <Badge variant="outline">Suggested</Badge>
      </div>
      <p className="mb-3 text-caption text-muted-foreground">Put together from the facts above. Nothing is used until you add it, and guests don&apos;t see it.</p>
      <h4 className="mb-1 text-caption font-medium text-muted-foreground">Agenda</h4>
      <ul className="space-y-1">
        {suggested.agenda.map((title) => {
          const added = planned.has(title.trim().toLowerCase());
          return (
            <li key={title} className="flex items-center justify-between gap-2">
              <span className="min-w-0 break-words">{title}</span>
              {added ? (
                <span className="flex shrink-0 items-center gap-1 text-caption text-muted-foreground">
                  <Check className="size-3.5" aria-hidden="true" /> On the agenda
                </span>
              ) : (
                <Button size="xs" variant="ghost" loading={busy === title} disabled={busy !== null} aria-label={`Add “${title}” to the agenda`} onClick={() => void add(title)}>
                  <Plus aria-hidden="true" /> Add
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="mt-1 text-caption text-danger-700">
          That couldn&apos;t be added. Try again.
        </p>
      ) : null}
      {suggested.checklist.length ? <Plain title="Before the meeting" items={suggested.checklist} /> : null}
      {suggested.questions.length ? <Plain title="Worth asking" items={suggested.questions} /> : null}
    </div>
  );
}

const Plain = ({ title, items }: { title: string; items: string[] }) => (
  <div className="mt-3">
    <h4 className="mb-1 text-caption font-medium text-muted-foreground">{title}</h4>
    <ul className="space-y-1">
      {items.map((item) => (
        <li key={item} className="break-words">
          {item}
        </li>
      ))}
    </ul>
  </div>
);
