"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Check, X } from "lucide-react";
import { assistantAction, conflictOptionsAction } from "@/app/(app)/calendar/actions";
import { bookForGuestAction } from "@/app/(app)/calendar/scheduling/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/input";
import type { CalendarEventView } from "@/lib/calendar/model";
import { formatInZone } from "@/lib/calendar/tz";
import type { AssistantPlan, ConflictOption } from "@/lib/server/calendar/assistant";
import type { ConflictPair } from "@/lib/server/calendar/queries";
import { eventKey } from "@/lib/calendar/layout";
import { colorStyle, timeRange, type Clock } from "./format";
import { routes } from "@/lib/routes";
import { SlotList } from "./slot-list";

const EXAMPLES = ["45 minutes with Sam tomorrow afternoon", "Weekly review on Friday at 10", "Cancel my booking with Sam"];

export interface PlannedMeeting {
  title: string;
  people: { emailAddress: string; name: string }[];
  startUtc: string;
  endUtc: string;
}

/**
 * Scheduling help beside the calendar. Everything here is a proposal: a time
 * opens the editor, a way out of an overlap goes through the usual questions.
 */
export function Planner({
  clock,
  version,
  onPlan,
  onOpen,
  onApply,
  onBooked,
  onClose,
}: {
  clock: Clock;
  /** Changes when events change, so overlaps are looked up again. */
  version: number;
  onPlan: (meeting: PlannedMeeting) => void;
  onOpen: (event: CalendarEventView) => void;
  onApply: (option: ConflictOption) => void;
  /** A booking was made; the calendar has to load it. */
  onBooked: (eventId: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = React.useState("");
  const [asked, setAsked] = React.useState("");
  const [chosen, setChosen] = React.useState<{ emailAddress: string; name: string }[]>([]);
  const [plan, setPlan] = React.useState<AssistantPlan | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [picked, setPicked] = React.useState<{ startUtc: string; endUtc: string; key: string } | null>(null);
  const [booking, setBooking] = React.useState(false);
  const [done, setDone] = React.useState<string | null>(null);

  async function book() {
    const guest = plan?.people[0];
    if (!plan?.bookingType || !guest || !picked) return;
    setBooking(true);
    const result = await bookForGuestAction({ typeSlug: plan.bookingType.slug, startUtc: picked.startUtc, endUtc: picked.endUtc, guestName: guest.name, guestEmail: guest.emailAddress, key: picked.key }).catch(() => null);
    setBooking(false);
    setPicked(null);
    if (!result?.ok) return setError(result?.message ?? "Couldn't reach MeetingOS. Look at your calendar before you try again.");
    setPlan(null);
    setText("");
    setDone(result.mail === "sent" ? `Booked. ${guest.name} has been emailed.` : `Booked, but ${guest.name} was not emailed. Tell them yourself.`);
    onBooked(result.eventId);
  }

  async function ask(request: string, people: { emailAddress: string; name: string }[]) {
    if (!request.trim() || busy) return;
    setBusy(true);
    setError(null);
    setDone(null);
    const result = await assistantAction(request, people).catch(() => null);
    setBusy(false);
    if (!result?.ok) {
      setError(result?.message ?? "Couldn't reach MeetingOS. Check your connection and try again.");
      return;
    }
    setAsked(request);
    setChosen(people);
    setPlan(result.plan);
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between border-b pl-4 pr-2">
        <h2 className="text-body font-semibold">Plan</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Close planning panel" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <section aria-label="Describe a meeting" className="p-4">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void ask(text, []);
            }}
          >
            <label htmlFor="planner-request" className="text-body font-medium">
              What do you want to schedule?
            </label>
            <Textarea
              id="planner-request"
              value={text}
              rows={2}
              maxLength={400}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void ask(text, []);
                }
              }}
              placeholder="30 minutes with Ada next Tuesday"
              className="mt-2 min-h-16"
            />
            <div className="mt-2 flex items-center justify-between gap-3">
              <p className="text-caption text-subtle-foreground">Nothing is saved until you confirm.</p>
              <Button type="submit" size="sm" loading={busy} disabled={!text.trim()}>
                Find times
              </Button>
            </div>
          </form>
          {error ? (
            <p role="alert" className="mt-3 text-caption font-medium text-danger-700">
              {error}
            </p>
          ) : null}
          {done ? (
            <p role="status" className="mt-3 text-body font-medium">
              {done}
            </p>
          ) : null}
          {!plan ? (
            <ul className="mt-4 space-y-0.5" aria-label="Examples">
              {EXAMPLES.map((example) => (
                <li key={example}>
                  <button
                    type="button"
                    onClick={() => {
                      setText(example);
                      void ask(example, []);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-muted-foreground hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                  >
                    <ArrowRight className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" /> {example}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-4 border-t pt-4" aria-live="polite">
              <h3 className="text-title-3 font-semibold">{plan.title}</h3>
              <Facts label="From your request" items={plan.confirmed} mark />
              <Facts label="Assumed, please check" items={plan.assumed} />
              {plan.unresolved.map((item) => (
                <div key={item.question} className="mt-3 rounded-lg border border-warning-200 bg-warning-50 p-3">
                  <p className="text-body font-medium text-warning-700">{item.question}</p>
                  {item.choices?.length ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {item.choices.map((person) => (
                        <Button key={person.emailAddress} size="xs" variant="outline" disabled={busy} title={person.emailAddress} onClick={() => void ask(asked, [...chosen, person])}>
                          {person.name}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
              {plan.change ? (
                <ul className="mt-3 divide-y border-y empty:hidden">
                  {plan.change.bookings.map((item) => (
                    <li key={item.id} className="flex items-center gap-3 py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body font-medium">{item.guestName}</span>
                        <span className="block text-caption text-muted-foreground">
                          {item.typeName}, {formatInZone(new Date(item.startUtc), clock.zone, { weekday: "short", month: "short", day: "numeric" })}, {timeRange(item, clock)}
                        </span>
                      </span>
                      <Link href={`${routes.settings.scheduling}?tab=bookings&booking=${item.id}&do=${plan.change!.intent}`} className={buttonVariants({ size: "xs", variant: "outline" })}>
                        {plan.change!.intent === "cancel" ? "Cancel" : "Move"}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
              <>
              <h4 className="mt-4 text-caption font-medium text-subtle-foreground">Open times</h4>
              <SlotList
                result={plan.suggestions}
                clock={clock}
                onPick={(slot) => plan.bookingType ? setPicked({ startUtc: slot.startUtc, endUtc: slot.endUtc, key: crypto.randomUUID() }) : onPlan({ title: plan.title, people: plan.people, startUtc: slot.startUtc, endUtc: slot.endUtc })}
              />
              </>
              )}
            </div>
          )}
        </section>
        <Overlaps clock={clock} version={version} onOpen={onOpen} onApply={onApply} />
      </div>
      <ConfirmDialog
        open={picked !== null}
        onOpenChange={(open) => (open || booking ? undefined : setPicked(null))}
        title={plan?.bookingType ? `Book ${plan.title}?` : "Book this?"}
        description={
          picked && plan?.people[0]
            ? `${formatInZone(new Date(picked.startUtc), clock.zone, { weekday: "long", month: "long", day: "numeric" })}, ${timeRange(picked, clock)}. MeetingOS emails ${plan.people[0].emailAddress} if your mailbox is connected.`
            : ""
        }
        confirmLabel="Book it"
        cancelLabel="Back"
        loading={booking}
        onConfirm={() => void book()}
      />
    </div>
  );
}

function Facts({ label, items, mark = false }: { label: string; items: string[]; mark?: boolean }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-3">
      <h4 className="text-caption font-medium text-subtle-foreground">{label}</h4>
      <ul className="mt-1 space-y-0.5 text-body">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2">
            {mark ? <Check className="mt-1 size-3.5 shrink-0 text-success-600" aria-hidden="true" /> : <span aria-hidden="true" className="mx-1 mt-2 size-1.5 shrink-0 rounded-full border border-border-strong" />}
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

const pairKey = (pair: ConflictPair) => `${eventKey(pair.a)}/${eventKey(pair.b)}`;
const refOf = (event: CalendarEventView) => ({ eventId: event.id, occurrenceStartUtc: event.occurrenceStartUtc });

function Overlaps({ clock, version, onOpen, onApply }: { clock: Clock; version: number; onOpen: (event: CalendarEventView) => void; onApply: (option: ConflictOption) => void }) {
  const [pairs, setPairs] = React.useState<ConflictPair[] | "loading" | "error">("loading");
  const [options, setOptions] = React.useState<Record<string, ConflictOption[] | "loading" | "error">>({});

  React.useEffect(() => {
    let current = true;
    // Not an action: those run one after another and would hold up a request.
    fetch("/api/calendar/conflicts", { cache: "no-store" })
      .then((response) => response.json() as Promise<{ ok: true; conflicts: ConflictPair[] } | { ok: false }>)
      .then((result) => {
        if (!current) return;
        setPairs(result.ok ? result.conflicts : "error");
        setOptions({});
      })
      .catch(() => current && setPairs("error"));
    return () => {
      current = false;
    };
  }, [version]);

  async function look(pair: ConflictPair) {
    const key = pairKey(pair);
    setOptions((all) => ({ ...all, [key]: "loading" }));
    const result = await conflictOptionsAction(refOf(pair.a), refOf(pair.b)).catch(() => null);
    setOptions((all) => ({ ...all, [key]: result?.ok ? result.options : "error" }));
  }

  return (
    <section aria-label="Overlaps" className="border-t p-4">
      <h3 className="text-body font-medium">Overlaps in the next 7 days</h3>
      {pairs === "loading" ? <p className="mt-1.5 text-body text-muted-foreground">Checking</p> : null}
      {pairs === "error" ? <p className="mt-1.5 text-body text-muted-foreground">Couldn&apos;t check for overlaps.</p> : null}
      {Array.isArray(pairs) && pairs.length === 0 ? <p className="mt-1.5 text-body text-muted-foreground">None. Your commitments don&apos;t collide.</p> : null}
      {Array.isArray(pairs) ? (
        <ul className="mt-1 divide-y">
          {pairs.map((pair) => {
            const found = options[pairKey(pair)];
            return (
              <li key={pairKey(pair)} className="py-3">
                <p className="text-caption font-medium text-subtle-foreground">
                  {formatInZone(new Date(pair.overlapStartUtc), clock.zone, { weekday: "short", month: "short", day: "numeric" })}
                </p>
                {[pair.a, pair.b].map((event) => (
                  <button
                    key={eventKey(event)}
                    type="button"
                    onClick={() => onOpen(event)}
                    className="mt-1 flex w-full items-baseline gap-2 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                    style={colorStyle(event.colorToken)}
                  >
                    <span aria-hidden="true" className="h-3 w-[3px] shrink-0 self-center rounded-full bg-[var(--c)]" />
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium hover:underline">{event.title}</span>
                    <span className="shrink-0 text-caption tabular-nums text-muted-foreground">{timeRange(event, clock)}</span>
                  </button>
                ))}
                {Array.isArray(found) ? (
                  found.length ? (
                    <ul className="mt-2 space-y-1">
                      {found.map((option, index) => (
                        <li key={index}>
                          <button
                            type="button"
                            onClick={() => onApply(option)}
                            className="w-full rounded-md border px-2.5 py-1.5 text-left text-caption hover:border-border-strong hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                          >
                            <span className="font-medium">{optionText(option, clock)}</span>
                            {"affectsGuests" in option && option.affectsGuests > 0 ? (
                              <span className="block text-muted-foreground">
                                Affects {option.affectsGuests} guest{option.affectsGuests === 1 ? "" : "s"}
                              </span>
                            ) : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-caption text-muted-foreground">No open time nearby. Open one of them to change it.</p>
                  )
                ) : (
                  <Button size="xs" variant="outline" className="mt-2" loading={found === "loading"} onClick={() => void look(pair)}>
                    {found === "error" ? "Try again" : "See options"}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

function optionText(option: ConflictOption, clock: Clock): string {
  if (option.kind === "decline") return `Decline ${option.title}`;
  const at = option.kind === "move" ? option.slot : option;
  const day = formatInZone(new Date(at.startUtc), clock.zone, { weekday: "short", month: "short", day: "numeric" });
  return option.kind === "move" ? `Move ${option.title} to ${day}, ${timeRange(at, clock)}` : `Shorten ${option.title} to ${timeRange(at, clock)}`;
}
