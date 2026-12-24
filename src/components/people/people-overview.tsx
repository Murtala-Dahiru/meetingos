"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Gavel, Search, UserPlus, Users } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import type { DirectoryCard, PeopleOverview } from "@/lib/server/people/directory";
import { cn } from "@/lib/utils";
import { ContactFormDialog } from "./contact-form-dialog";
import { FollowUpRow } from "./follow-ups";
import { Day, linkClass, PersonMark, Quiet, Section, TextLink } from "./shared";

/** What is next with the people you know, then who they are. */
export function PeopleOverviewView({ overview }: { overview: PeopleOverview }) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [adding, setAdding] = React.useState(false);

  if (overview.totalPeople === 0) {
    return (
      <>
        <EmptyState
          size="lg"
          icon={Users}
          title="No people yet"
          description="People you exchange mail with or invite to meetings appear here. You can also add someone yourself, or import a list."
          actions={
            <>
              <Button size="sm" onClick={() => setAdding(true)}><UserPlus aria-hidden="true" /> New person</Button>
              <Link href="/people/import" className={buttonVariants({ variant: "outline", size: "sm" })}>Import from CSV</Link>
            </>
          }
        />
        {adding ? <ContactFormDialog onClose={() => setAdding(false)} onSaved={(id) => router.push(`/people/${id}`)} /> : null}
      </>
    );
  }

  return (
    <div className="grid gap-x-12 gap-y-9 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-9">
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            router.push(`/people?tab=directory${query.trim() ? `&q=${encodeURIComponent(query.trim())}` : ""}`);
          }}
        >
          <Input type="search" aria-label="Search people" placeholder={`Search ${overview.totalPeople.toLocaleString()} ${overview.totalPeople === 1 ? "person" : "people"}`} leadingIcon={<Search />} value={query} onChange={(event) => setQuery(event.target.value)} />
        </form>

        <Section title="Upcoming meetings" action={<TextLink href="/calendar" className="text-muted-foreground">Calendar</TextLink>}>
          {overview.upcoming.length === 0 ? (
            <Quiet>No meetings with people you know in the coming weeks.</Quiet>
          ) : (
            <ul className="divide-y">
              {overview.upcoming.map((meeting) => (
                <li key={meeting.key} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-3 sm:flex-nowrap">
                  <Day iso={meeting.startUtc} time className="w-full shrink-0 text-[13px] tabular-nums text-muted-foreground sm:w-44" />
                  <Link href={meeting.href} className={cn("min-w-0 truncate text-body sm:flex-1", linkClass)}>{meeting.title}</Link>
                  <span className="max-w-full shrink-0 truncate text-[13px] text-muted-foreground sm:max-w-56">
                    {meeting.people.slice(0, 2).map((person) => person.name).join(", ")}
                    {meeting.people.length > 2 ? ` and ${meeting.people.length - 2} more` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Follow-ups" action={overview.openFollowUps > overview.followUps.length ? <TextLink href="/people?tab=follow-ups" className="text-muted-foreground">All {overview.openFollowUps}</TextLink> : null}>
          {overview.followUps.length === 0 ? <Quiet>Nothing open. Add a follow-up from anyone&rsquo;s profile.</Quiet> : <ul className="divide-y">{overview.followUps.map((item) => <FollowUpRow key={item.id} item={item} />)}</ul>}
        </Section>

        {overview.activity.length > 0 ? (
          <Section title="Decided and done">
            <ul className="divide-y">
              {overview.activity.map((item) => {
                const Icon = item.kind === "decision" ? Gavel : CheckCircle2;
                return (
                  <li key={item.key} className="flex items-start gap-3 py-3">
                    <Icon className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-body text-foreground"><span className="sr-only">{item.kind === "decision" ? "Decision: " : "Completed: "}</span>{item.title}</p>
                      <p className="mt-0.5 truncate text-caption text-muted-foreground">
                        <Link href={`/meetings/${item.meetingId}?tab=${item.kind === "decision" ? "decisions" : "actions"}`} className={linkClass}>{item.meetingTitle}</Link>
                        {" with "}
                        {item.people.slice(0, 2).map((person) => person.name).join(", ")}
                        {item.people.length > 2 ? ` and ${item.people.length - 2} more` : ""}
                      </p>
                    </div>
                    <Day iso={item.at} className="shrink-0 text-caption text-muted-foreground" />
                  </li>
                );
              })}
            </ul>
          </Section>
        ) : null}
      </div>

      <div className="min-w-0 space-y-9">
        {overview.duplicates > 0 ? (
          <Link href="/people/duplicates" className="block rounded-lg border bg-surface px-4 py-3 text-[13px] leading-5 text-muted-foreground transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
            <span className="font-medium text-foreground">{overview.duplicates === 1 ? "Two records may be one person" : `${overview.duplicates} pairs may be the same person`}</span>
            <br />Compare and decide
          </Link>
        ) : null}
        <PeopleList title="Recent contact" people={overview.recentlyContacted} detail={(person) => person.lastInteractionAt} empty="Nobody yet. This follows your mail and meetings." />
        {overview.frequent.length > 0 ? (
          <Section title="Most conversations, last 90 days">
            <ul className="pt-1">
              {overview.frequent.map((person) => (
                <li key={person.id}>
                  <PersonLink id={person.id} name={person.name} token={person.avatarToken} end={<span className="tabular-nums">{person.conversations}</span>} />
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        <PeopleList title="Recently added" people={overview.recentlyAdded} detail={(person) => person.createdAt} empty="" />
      </div>
    </div>
  );
}

function PersonLink({ id, name, token, detail, end }: { id: string; name: string; token: string; detail?: string | null; end?: React.ReactNode }) {
  return (
    <Link href={`/people/${id}`} className="-mx-2 flex items-center gap-2.5 rounded-lg px-2 py-2 transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
      <PersonMark name={name} token={token} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-foreground">{name}</span>
        {detail ? <span className="block truncate text-caption text-muted-foreground">{detail}</span> : null}
      </span>
      <span className="shrink-0 text-caption text-muted-foreground">{end}</span>
    </Link>
  );
}

function PeopleList({ title, people, detail, empty }: { title: string; people: DirectoryCard[]; detail: (person: DirectoryCard) => string | null; empty: string }) {
  return (
    <Section title={title}>
      {people.length === 0 ? <Quiet>{empty}</Quiet> : (
        <ul className="pt-1">
          {people.map((person) => {
            const at = detail(person);
            return <li key={person.id}><PersonLink id={person.id} name={person.name} token={person.avatarToken} detail={person.organization ?? person.emailAddress} end={at ? <Day iso={at} /> : null} /></li>;
          })}
        </ul>
      )}
    </Section>
  );
}
