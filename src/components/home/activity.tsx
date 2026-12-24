"use client";

import Link from "next/link";
import { useWatch } from "@/components/communicate/chat-provider";
import { PersonAvatar } from "@/components/communicate/shared";
import { SectionTitle } from "@/components/app/page-header";
import { Person } from "@/components/home/person";
import { CoverLink, HomePart, RowsSkeleton, plural, rowHover, rowSpace, textLink } from "@/components/home/shared";
import { useHome } from "@/components/home/use-home";
import { capital, type HomeClock } from "@/lib/home/clock";
import type { HomeOutcome, HomePerson, OrganizationNews } from "@/lib/home/model";
import type { HomeSectionId } from "@/lib/preferences";
import { cn } from "@/lib/utils";

/** What surrounds the day: people, what meetings led to, the organization. */
export function ActivitySections({ show }: { show: HomeSectionId[] }) {
  if (show.length === 0) return null;
  return (
    <HomePart name="activity" title="People and recent work" fallback={<RowsSkeleton title={show[0] === "people" ? "People" : "Recent outcomes"} rows={2} />}>
      {(activity) => {
        const sections = show.flatMap((id) => {
          if (id === "people" && activity.people.length > 0) return [<People key={id} people={activity.people} />];
          if (id === "outcomes" && activity.outcomes.length > 0) return [<Outcomes key={id} outcomes={activity.outcomes} />];
          if (id === "organization" && activity.organization && hasNews(activity.organization)) return [<Organization key={id} news={activity.organization} />];
          return [];
        });
        return sections.length > 0 ? <div className="grid gap-x-12 gap-y-10 md:grid-cols-2">{sections}</div> : null;
      }}
    </HomePart>
  );
}

function reason({ why }: HomePerson, clock: HomeClock, now: number): string {
  if (why.kind === "meeting") return Date.parse(why.at) <= now ? "In a meeting with you" : `Meeting ${clock.when(why.at)}`;
  return why.kind === "chat" ? `Last message ${clock.day(why.at)}` : `In touch ${clock.day(why.at)}`;
}

function People({ people }: { people: HomePerson[] }) {
  const { clock, now } = useHome();
  useWatch(people.flatMap((person) => person.userId ?? []));
  return (
    <section id="people" aria-labelledby="people-title" className="md:col-span-2">
      <SectionTitle
        id="people-title"
        title="People"
        action={
          <Link href="/people" className={cn(textLink, "text-[13px] max-sm:flex max-sm:min-h-11 max-sm:items-center")}>
            All people
          </Link>
        }
      />
      <ul className="-mx-2 grid grid-cols-1 pt-2 sm:grid-cols-2 lg:grid-cols-4">
        {people.map((person) => (
          <li key={person.key} className="min-w-0">
            <Person
              person={person.ref}
              name={person.name}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
            >
              <PersonAvatar id={person.userId} name={person.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium text-foreground">{person.name}</span>
                <span className="block truncate text-[13px] leading-5 text-muted-foreground">{reason(person, clock, now)}</span>
              </span>
            </Person>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Outcomes({ outcomes }: { outcomes: HomeOutcome[] }) {
  const { clock } = useHome();
  return (
    <section id="outcomes" aria-labelledby="outcomes-title" className="min-w-0 md:only:col-span-2">
      <SectionTitle id="outcomes-title" title="Recent outcomes" />
      <ul className="-mx-3 pt-1">
        {outcomes.map((item) => (
          <li key={item.id} className={cn(rowHover, rowSpace, "flex items-baseline gap-4")}>
            <div className="min-w-0 flex-1">
              <CoverLink href={`/meetings/${item.id}`} className="block truncate text-body font-medium text-foreground">
                {item.title}
              </CoverLink>
              <p className="truncate text-[13px] leading-5 text-muted-foreground">
                {[
                  item.decisions > 0 ? plural(item.decisions, "decision") : null,
                  item.actions > 0 ? `${plural(item.actions, "action")}${item.openActions > 0 ? `, ${item.openActions} open` : ", all done"}` : null,
                  item.recording ? "recorded" : null,
                ]
                  .filter(Boolean)
                  .join(", ")}
                {item.toReview ? <span className="font-medium text-brand-700">. Ready to review</span> : null}
              </p>
            </div>
            <span className="shrink-0 text-caption tabular-nums text-muted-foreground">{capital(clock.day(item.at))}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const hasNews = (news: OrganizationNews) => news.joined.length > 0 || (news.invitations?.open ?? 0) > 0 || (news.running ?? 0) > 0;

function Organization({ news }: { news: OrganizationNews }) {
  const { clock } = useHome();
  const line = cn(rowSpace, "text-body text-muted-foreground");
  return (
    <section id="organization" aria-labelledby="organization-title" className="min-w-0 md:only:col-span-2">
      <SectionTitle id="organization-title" title={news.name} />
      <ul className="pt-1">
        {news.joined.map((person) => (
          <li key={person.userId} className={line}>
            <Person person={`u_${person.userId}`} name={person.name} className="font-medium text-foreground underline-offset-4 hover:underline">
              {person.name}
            </Person>{" "}
            joined {clock.day(person.at)}.
          </li>
        ))}
        {news.running ? (
          <li className={line}>
            <Link href="/meetings" className={textLink}>
              {plural(news.running, "meeting")}
            </Link>{" "}
            {news.running === 1 ? "is" : "are"} running in the organization.
          </li>
        ) : null}
        {news.invitations && news.invitations.open > 0 ? (
          <li className={line}>
            <Link href="/settings/members" className={textLink}>
              {plural(news.invitations.open, "invitation")}
            </Link>{" "}
            {news.invitations.open === 1 ? "hasn’t" : "haven’t"} been accepted yet
            {news.invitations.nextExpiry ? `. ${news.invitations.open === 1 ? "It expires" : "The first expires"} ${clock.day(news.invitations.nextExpiry)}` : ""}.
          </li>
        ) : null}
      </ul>
    </section>
  );
}
