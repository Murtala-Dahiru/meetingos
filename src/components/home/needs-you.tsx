"use client";

import * as React from "react";
import Link from "next/link";
import { AtSign, CalendarClock, CalendarPlus, Check, CheckCheck, Crosshair, Ellipsis, ExternalLink, Mail, MoonStar, PhoneMissed, Plus, UserRoundPlus } from "lucide-react";
import { SectionTitle } from "@/components/app/page-header";
import { CoverLink, HomePart, RowsSkeleton, plural, rowHover, rowSpace, textLink } from "@/components/home/shared";
import type { HomeActions } from "@/components/home/use-actions";
import { useHome } from "@/components/home/use-home";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SegmentedControl } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { capital } from "@/lib/home/clock";
import { reasonFor, type Commitment, type CommitmentGroup, type FocusItem, type FocusKind, type FocusPart } from "@/lib/home/model";
import { cn } from "@/lib/utils";

/**
 * What needs the user, most pressing first and with the next step on it. The
 * first entry is the answer to "what now" and is set larger; the rest are
 * rows. The same place holds every open commitment and what was finished.
 */

export type NeedsYouView = "now" | "open" | "done";
/** The first entry and five rows; the rest is one click away. */
const SHOWN = 6;

interface Tools {
  actions: HomeActions;
  onFocus: (item: Commitment) => void;
  onReschedule: (item: Commitment) => void;
}

export function NeedsYou({
  view,
  onView,
  onAdd,
  className,
  ...tools
}: Tools & { view: NeedsYouView; onView: (view: NeedsYouView) => void; onAdd: () => void; className?: string }) {
  return (
    <HomePart name="focus" title="Needs you" className={className} fallback={<Waiting className={className} />}>
      {(loaded) => {
        const { gone } = tools.actions;
        const focus = gone.size === 0 ? loaded : { ...loaded, items: loaded.items.filter((item) => !gone.has(item.key)), commitments: loaded.commitments.filter((item) => !gone.has(item.key)) };
        return (
          <section id="needs-you" aria-labelledby="needs-you-title" className={cn("scroll-mt-6", className)}>
            <SectionTitle
              id="needs-you-title"
              title="Needs you"
              count={focus.items.length}
              action={
                <span className="flex items-center gap-1.5">
                  <SegmentedControl
                    size="sm"
                    aria-label="What to show"
                    options={[
                      { value: "now", label: "Now" },
                      { value: "open", label: "All open" },
                      { value: "done", label: "Done" },
                    ]}
                    value={view}
                    onValueChange={onView}
                  />
                  <Tooltip content="Add a commitment">
                    <Button variant="ghost" size="icon-xs" className="max-sm:size-11" aria-label="Add a commitment" onClick={onAdd}>
                      <Plus aria-hidden="true" />
                    </Button>
                  </Tooltip>
                </span>
              }
            />
            {view === "now" ? <Now focus={focus} onView={onView} {...tools} /> : <Commitments focus={focus} view={view} {...tools} />}
          </section>
        );
      }}
    </HomePart>
  );
}

function Waiting({ className }: { className?: string }) {
  return (
    <div className={className} aria-busy="true">
      <SectionTitle title="Needs you" />
      <div className="space-y-2 py-4" aria-hidden="true">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-6 w-3/5" />
        <Skeleton className="h-3.5 w-2/5" />
      </div>
      <RowsSkeleton title="" rows={3} mark="size-[18px]" className="[&>div]:hidden" />
    </div>
  );
}

/* ─── Now ───────────────────────────────────────────────────────────────── */

function useDay() {
  // The bounds of the day follow the clock on the page, not the moment it was loaded.
  const { clock, now } = useHome();
  const start = Date.parse(clock.fromInput(clock.toInput(new Date(now).toISOString()).slice(0, 11) + "00:00")!);
  return { start, end: start + 86_400_000 };
}

function Now({ focus, onView, ...tools }: Tools & { focus: FocusPart; onView: (view: NeedsYouView) => void }) {
  const [all, setAll] = React.useState(false);
  const items = focus.items;
  const [lead, ...rest] = items;
  if (!lead) {
    const ahead = focus.counts.upcoming;
    return (
      <div className="py-5">
        <p className="text-title-3 font-semibold tracking-[-0.015em] text-foreground">Nothing needs you right now.</p>
        <p className="mt-1 text-body text-muted-foreground">
          {ahead > 0 ? (
            <>
              <button type="button" onClick={() => onView("open")} className={textLink}>
                {plural(ahead, "commitment")}
              </button>{" "}
              {ahead === 1 ? "comes" : "come"} later.
            </>
          ) : (
            "Invitations, approvals, mentions and what you promised will appear here."
          )}
        </p>
      </div>
    );
  }
  const shown = all ? rest : rest.slice(0, SHOWN - 1);
  return (
    <>
      <Lead key={lead.key} item={lead} {...tools} />
      {rest.length > 0 ? (
        <ul className="-mx-3 border-t pt-1">
          {shown.map((item) => (
            <Row key={item.key} item={item} {...tools} />
          ))}
        </ul>
      ) : null}
      {rest.length > SHOWN - 1 ? (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={cn(textLink, "mt-1 py-1 text-[13px] max-sm:min-h-11")}>
          {all ? "Show fewer" : `Show ${rest.length - SHOWN + 1} more`}
        </button>
      ) : null}
    </>
  );
}

function useReason(item: FocusItem) {
  const { clock, now } = useHome();
  const day = useDay();
  return reasonFor(item, now, day.start, day.end, clock);
}

const TONE = { danger: "font-medium text-danger-700", strong: "font-medium text-foreground", quiet: "text-muted-foreground" };

function Lead({ item, ...tools }: Tools & { item: FocusItem }) {
  const reason = useReason(item);
  const busy = tools.actions.busy.has(item.key);
  return (
    <div className={cn("py-4 transition-opacity group-data-[density=compact]/home:py-3", busy && "opacity-55")} aria-busy={busy}>
      <p className={cn("flex items-center gap-2 text-[13px] leading-5", TONE[reason.tone])}>
        <KindIcon kind={item.kind} className={cn("size-4", reason.tone === "danger" ? "text-danger-700" : "text-muted-foreground")} />
        {reason.text}
      </p>
      <h3 className="mt-1 text-title-3 font-semibold tracking-[-0.015em] text-foreground">
        <Link href={item.href} className="line-clamp-2 break-words rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
          {item.title}
        </Link>
      </h3>
      {item.from ? <p className="mt-0.5 truncate text-body text-muted-foreground">{item.from}</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2 max-sm:[&_a]:min-h-11 max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11">
        <Steps item={item} big busy={busy} {...tools} />
      </div>
    </div>
  );
}

/** A single small button stays beside the text on a phone too; several go below it. */
const BESIDE = "max-sm:flex max-sm:items-center max-sm:gap-2 max-sm:[&>div:last-child]:mt-0";

function Row({ item, ...tools }: Tools & { item: FocusItem }) {
  const reason = useReason(item);
  const busy = tools.actions.busy.has(item.key);
  return (
    <li className={cn(rowHover, rowSpace, "flex items-start gap-3 transition-opacity", busy && "opacity-55")} aria-busy={busy}>
      {item.commitment && !item.commitment.needsAccept && item.commitment.can.complete ? (
        <Tick title={item.title} busy={busy} onClick={() => void tools.actions.complete(item.key, item.title)} />
      ) : (
        <KindIcon kind={item.kind} className="mt-0.5 size-[18px] text-muted-foreground" />
      )}
      <div className={cn("min-w-0 flex-1 sm:flex sm:items-center sm:gap-4", item.commitment && !item.commitment.needsAccept && BESIDE)}>
        <div className="min-w-0 flex-1">
          <CoverLink href={item.href} className="block truncate text-body font-medium text-foreground">
            {item.title}
          </CoverLink>
          <p className="truncate text-[13px] leading-5 text-muted-foreground">
            <span className={TONE[reason.tone]}>{reason.text}</span>
            {item.from ? <span>, {item.from}</span> : null}
          </p>
        </div>
        <div className="relative z-10 flex shrink-0 items-center gap-1.5 max-sm:mt-1.5 max-sm:empty:hidden max-sm:[&_a]:min-h-11 max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11">
          <Steps item={item} busy={busy} {...tools} />
        </div>
      </div>
    </li>
  );
}

const ICONS: Record<FocusKind, typeof Mail> = { approval: CheckCheck, booking: UserRoundPlus, invitation: CalendarPlus, call: PhoneMissed, mention: AtSign, assignment: Check, mail: Mail, commitment: Check };
function KindIcon({ kind, className }: { kind: FocusKind; className?: string }) {
  const Icon = ICONS[kind];
  return <Icon className={cn("shrink-0", className)} strokeWidth={1.8} aria-hidden="true" />;
}

function Tick({ title, busy, onClick }: { title: string; busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Complete: ${title}`}
      disabled={busy}
      onClick={onClick}
      className="relative z-10 mt-px flex size-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-border-strong text-transparent transition-colors after:absolute after:-inset-3 hover:border-brand-600 hover:bg-brand-600 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <Check className="size-3" strokeWidth={3} aria-hidden="true" />
    </button>
  );
}

/** The next step for an entry: what can be settled here is, the rest opens. */
function Steps({ item, big = false, busy, actions, onFocus, onReschedule }: Tools & { item: FocusItem; big?: boolean; busy: boolean }) {
  const size = big ? "sm" : "xs";
  const first = big ? "primary" : "outline";
  // Buttons that say the same on every row name what they are about.
  const name = (label: string) => `${label}: ${item.title}`;
  const open = (label: string) => (
    <Link href={item.href} aria-label={name(label)} className={buttonVariants({ variant: first, size })}>
      {label}
    </Link>
  );
  switch (item.kind) {
    case "approval":
      return (
        <>
          <Button size={size} variant={first} disabled={busy} aria-label={name("Approve")} onClick={() => void actions.change(item.key, "approve")}>
            Approve
          </Button>
          <Button size={size} variant={big ? "outline" : "ghost"} disabled={busy} aria-label={name("Reject")} onClick={() => void actions.change(item.key, "reject")}>
            Reject
          </Button>
        </>
      );
    case "invitation":
      return (
        <>
          <Button size={size} variant={first} disabled={busy} aria-label={name("Accept")} onClick={() => void actions.answer(item.key, item.eventId!, item.title, "accepted")}>
            Accept
          </Button>
          {big ? (
            <Button size={size} variant="outline" disabled={busy} aria-label={name("Maybe")} onClick={() => void actions.answer(item.key, item.eventId!, item.title, "tentative")}>
              Maybe
            </Button>
          ) : null}
          <Button size={size} variant={big ? "outline" : "ghost"} disabled={busy} aria-label={name("Decline")} onClick={() => void actions.answer(item.key, item.eventId!, item.title, "declined")}>
            Decline
          </Button>
        </>
      );
    case "booking":
      return (
        <>
          <Button size={size} variant={first} disabled={busy} aria-label={name("Confirm")} onClick={() => void actions.approveBooking(item.key, item.title)}>
            Confirm
          </Button>
          {big ? (
            <Link href={item.href} aria-label={name("Review")} className={buttonVariants({ variant: "outline", size })}>
              Review
            </Link>
          ) : null}
        </>
      );
    case "call":
      return open("Open chat");
    case "mention":
    case "mail":
      return open("Reply");
    default: {
      const commitment = item.commitment!;
      return (
        <>
          {commitment.needsAccept ? (
            <Button size={size} variant={first} disabled={busy} aria-label={name("Accept")} onClick={() => void actions.change(item.key, "accept")}>
              Accept
            </Button>
          ) : big && commitment.can.complete ? (
            <Button size={size} variant={first} disabled={busy} aria-label={name("Mark done")} onClick={() => void actions.complete(item.key, item.title)}>
              <Check aria-hidden="true" /> Mark done
            </Button>
          ) : null}
          {big && commitment.can.complete ? (
            <Button size={size} variant="outline" disabled={busy} onClick={() => onFocus(commitment)}>
              <Crosshair aria-hidden="true" /> Focus
            </Button>
          ) : null}
          <More item={commitment} busy={busy} actions={actions} onFocus={onFocus} onReschedule={onReschedule} size={big ? "icon-sm" : "icon-xs"} />
        </>
      );
    }
  }
}

function More({ item, busy, actions, onFocus, onReschedule, size }: Tools & { item: Commitment; busy: boolean; size: "icon-sm" | "icon-xs" }) {
  const { clock } = useHome();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size={size} disabled={busy} aria-label={`More for ${item.title}`}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {item.needsAccept && item.can.complete ? (
          <DropdownMenuItem onSelect={() => void actions.complete(item.key, item.title)}>
            <Check aria-hidden="true" /> Mark done
          </DropdownMenuItem>
        ) : null}
        {item.can.reschedule ? (
          <DropdownMenuItem onSelect={() => onReschedule(item)}>
            <CalendarClock aria-hidden="true" /> Change the date
          </DropdownMenuItem>
        ) : null}
        {item.can.snooze ? (
          <DropdownMenuItem onSelect={() => void actions.change(item.key, "snooze", { snoozeUntil: clock.morning(1) })}>
            <MoonStar aria-hidden="true" /> Snooze until tomorrow
          </DropdownMenuItem>
        ) : null}
        {item.can.complete ? (
          <DropdownMenuItem onSelect={() => onFocus(item)}>
            <Crosshair aria-hidden="true" /> Focus on it
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem asChild>
          <Link href={item.href}>
            <ExternalLink aria-hidden="true" /> Open
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ─── Every commitment ──────────────────────────────────────────────────── */

const GROUPS: { id: CommitmentGroup; label: string }[] = [
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "upcoming", label: "Later" },
  { id: "waiting", label: "On hold" },
  { id: "others", label: "Waiting for others" },
];
const FOLD = 5;

function Commitments({ focus, view, ...tools }: Tools & { focus: FocusPart; view: NeedsYouView }) {
  const [open, setOpen] = React.useState<string[]>([]);
  const groups = (view === "done" ? [{ id: "completed" as const, label: "Finished in the last seven days" }] : GROUPS)
    .flatMap((group) => {
      const items = focus.commitments.filter((item) => item.group === group.id);
      return [
        { ...group, key: group.id as string, items: items.filter((item) => !item.suggested) },
        { ...group, key: `${group.id}-suggested`, label: "Suggested by AI", items: items.filter((item) => item.suggested) },
      ];
    })
    .filter((group) => group.items.length > 0);
  if (groups.length === 0) {
    return <p className="py-5 text-body text-muted-foreground">{view === "done" ? "Nothing was finished in the last seven days." : "You have no open commitments."}</p>;
  }
  return groups.map((group) => {
    const all = open.includes(group.key) || group.items.length <= FOLD + 1;
    return (
      <div key={group.key}>
        <h3 className={cn("pb-1 pt-4 text-caption font-semibold", group.id === "overdue" ? "text-danger-700" : "text-muted-foreground")}>
          {group.label} <span className="font-normal tabular-nums">{group.items.length}</span>
        </h3>
        <ul className="-mx-3">
          {(all ? group.items : group.items.slice(0, FOLD)).map((item) => (
            <CommitmentRow key={item.key} item={item} {...tools} />
          ))}
        </ul>
        {all && !open.includes(group.key) ? null : (
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setOpen((list) => (all ? list.filter((key) => key !== group.key) : [...list, group.key]))}
            className={cn(textLink, "mt-1 py-1 text-[13px] max-sm:min-h-11")}
          >
            {all ? "Show fewer" : `Show ${group.items.length - FOLD} more`}
          </button>
        )}
      </div>
    );
  });
}

function CommitmentRow({ item, ...tools }: Tools & { item: Commitment }) {
  const { clock } = useHome();
  const busy = tools.actions.busy.has(item.key);
  const done = item.group === "completed";
  const facts = [
    done ? (item.completedAt ? capital(clock.when(item.completedAt)) : null) : item.dueAt ? `Due ${clock.when(item.dueAt)}` : "No date",
    item.from,
    !done && (item.level === "urgent" || item.level === "high") ? `${item.level} priority` : null,
    item.status === "blocked" ? "blocked" : item.status === "snoozed" ? "snoozed" : null,
  ].filter(Boolean);
  return (
    <li className={cn(rowHover, rowSpace, "flex items-start gap-3 transition-opacity", busy && "opacity-55")} aria-busy={busy}>
      {done ? (
        <span className="mt-px flex size-[18px] shrink-0 items-center justify-center rounded-full bg-success-600 text-white">
          <Check className="size-3" strokeWidth={3} aria-hidden="true" />
        </span>
      ) : item.can.complete && !item.needsAccept ? (
        <Tick title={item.title} busy={busy} onClick={() => void tools.actions.complete(item.key, item.title)} />
      ) : (
        <Check className="mt-0.5 size-[18px] shrink-0 text-subtle-foreground" strokeWidth={1.8} aria-hidden="true" />
      )}
      <div className={cn("min-w-0 flex-1 sm:flex sm:items-center sm:gap-4", !item.needsAccept && !(item.suggested && !done) && BESIDE)}>
        <div className="min-w-0 flex-1">
          <CoverLink href={item.href} className={cn("block truncate text-body font-medium", done ? "text-muted-foreground" : "text-foreground")}>
            {item.title}
          </CoverLink>
          <p className={cn("truncate text-[13px] leading-5", item.group === "overdue" ? "text-danger-700" : "text-muted-foreground")}>{facts.join(", ")}</p>
        </div>
        <div className="relative z-10 flex shrink-0 items-center gap-1.5 max-sm:mt-1.5 max-sm:empty:hidden max-sm:[&_a]:min-h-11 max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11">
          {done ? (
            item.can.reopen ? (
              <Button size="xs" variant="ghost" disabled={busy} aria-label={`Reopen: ${item.title}`} onClick={() => void tools.actions.change(item.key, "reopen")}>
                Reopen
              </Button>
            ) : null
          ) : item.suggested && item.source === "follow-up" ? (
            <>
              <Button size="xs" variant="outline" disabled={busy} aria-label={`Add: ${item.title}`} onClick={() => void tools.actions.change(item.key, "confirm")}>
                Add
              </Button>
              <Button size="xs" variant="ghost" disabled={busy} aria-label={`Dismiss: ${item.title}`} onClick={() => void tools.actions.change(item.key, "dismiss")}>
                Dismiss
              </Button>
            </>
          ) : (
            <>
              {item.needsAccept ? (
                <Button size="xs" variant="outline" disabled={busy} aria-label={`Accept: ${item.title}`} onClick={() => void tools.actions.change(item.key, "accept")}>
                  Accept
                </Button>
              ) : null}
              <More item={item} busy={busy} size="icon-xs" {...tools} />
            </>
          )}
        </div>
      </div>
    </li>
  );
}

