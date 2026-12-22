"use client";

/**
 * Guest booking flow — Calendly-simple, MeetingOS-native: pick a meeting
 * type, pick a real available slot (shown in the guest's own time zone),
 * answer required questions, confirm. Slots come from the live availability
 * engine; the confirmation revalidates transactionally.
 */

import * as React from "react";
import { CalendarCheck2, Clock, Globe2, Loader2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Logo } from "@/components/shared/logo";
import { cn } from "@/lib/utils";
import { browserTimeZone, formatInZone, parseDayKey } from "@/lib/calendar/tz";
import type { PublicBookingProfile } from "@/lib/server/booking/service";

interface SlotDay {
  dayKey: string;
  slots: { startUtc: string; endUtc: string }[];
}

interface Question {
  id: string;
  label: string;
  required: boolean;
  kind: string;
}

type Step = "type" | "when" | "details" | "done";

export function BookingFlow({
  profile,
  organizerTimeZone,
}: {
  profile: PublicBookingProfile;
  organizerTimeZone: string;
}) {
  const guestTimeZone = React.useMemo(() => browserTimeZone(), []);
  const [step, setStep] = React.useState<Step>("type");
  const [selectedType, setSelectedType] = React.useState<(typeof profile.meetingTypes)[number] | null>(null);
  const [days, setDays] = React.useState<SlotDay[]>([]);
  const [questions, setQuestions] = React.useState<Question[]>([]);
  const [loadingSlots, setLoadingSlots] = React.useState(false);
  const [slotsError, setSlotsError] = React.useState<string | null>(null);
  const [selectedDay, setSelectedDay] = React.useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = React.useState<{ startUtc: string; endUtc: string } | null>(null);
  const [guestName, setGuestName] = React.useState("");
  const [guestEmail, setGuestEmail] = React.useState("");
  const [answers, setAnswers] = React.useState<Record<string, string>>({});
  const [company, setCompany] = React.useState(""); // honeypot
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirmation, setConfirmation] = React.useState<{
    when: string;
    manageToken: string;
  } | null>(null);

  const loadSlots = React.useCallback(async (slug: string) => {
    setLoadingSlots(true);
    setSlotsError(null);
    try {
      const response = await fetch(`/api/book/${profile.slug}/slots?type=${encodeURIComponent(slug)}`);
      const data = (await response.json()) as {
        ok: boolean;
        days?: SlotDay[];
        questions?: Question[];
        message?: string;
      };
      if (!data.ok) throw new Error(data.message ?? "Could not load availability.");
      setDays(data.days ?? []);
      setQuestions(data.questions ?? []);
      setSelectedDay(data.days?.find((day) => day.slots.length > 0)?.dayKey ?? null);
    } catch (cause) {
      setSlotsError(cause instanceof Error ? cause.message : "Could not load availability.");
    } finally {
      setLoadingSlots(false);
    }
  }, [profile.slug]);

  function chooseType(type: (typeof profile.meetingTypes)[number]) {
    setSelectedType(type);
    setStep("when");
    void loadSlots(type.slug);
  }

  async function submit() {
    if (!selectedType || !selectedSlot) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`/api/book/${profile.slug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingTypeSlug: selectedType.slug,
          slotStartUtc: selectedSlot.startUtc,
          slotEndUtc: selectedSlot.endUtc,
          guestName,
          guestEmail,
          guestTimeZone,
          answers: questions.map((question) => ({
            questionId: question.id,
            answer: answers[question.id] ?? "",
          })),
          company,
        }),
      });
      const data = (await response.json()) as { ok: boolean; message?: string; manageToken?: string };
      if (!data.ok) throw new Error(data.message ?? "Booking failed.");
      setConfirmation({ when: selectedSlot.startUtc, manageToken: data.manageToken ?? "" });
      setStep("done");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Booking failed.");
      // Availability may have changed — refresh the grid.
      if (selectedType) void loadSlots(selectedType.slug);
      setStep("when");
    } finally {
      setSubmitting(false);
    }
  }

  const selectedDaySlots = days.find((day) => day.dayKey === selectedDay)?.slots ?? [];

  return (
    <main className="flex min-h-dvh flex-col items-center bg-surface px-4 py-10 sm:py-16">
      <Link href="/" className="mb-8" aria-label="MeetingOS home">
        <Logo />
      </Link>

      <div className="w-full max-w-2xl">
        <header className="rounded-t-2xl border bg-background p-6 sm:p-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">{profile.heading}</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {profile.name}
                {profile.showOrganization && profile.organizationName ? ` · ${profile.organizationName}` : ""}
              </p>
            </div>
            {profile.title ? (
              <p className="hidden max-w-40 text-right text-xs leading-relaxed text-subtle-foreground sm:block">
                {profile.title}
              </p>
            ) : null}
          </div>
          {profile.bio ? <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{profile.bio}</p> : null}
          <p className="mt-4 flex items-center gap-1.5 text-xs text-subtle-foreground">
            <Globe2 className="size-3.5" aria-hidden="true" />
            Times shown in your time zone ({guestTimeZone.replace(/_/g, " ")}) · host in {organizerTimeZone.replace(/_/g, " ")}
          </p>
        </header>

        <div className="rounded-b-2xl border border-t-0 bg-background p-6 sm:p-8">
          {step === "type" ? (
            <div>
              <h2 className="text-sm font-semibold text-foreground">Choose a meeting type</h2>
              <div className="mt-4 grid gap-3">
                {profile.meetingTypes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No meeting types are available yet.</p>
                ) : (
                  profile.meetingTypes.map((type) => (
                    <button
                      key={type.id}
                      type="button"
                      onClick={() => chooseType(type)}
                      className="group flex items-center justify-between gap-4 rounded-xl border p-4 text-left transition-colors hover:border-brand-300 hover:bg-brand-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                    >
                      <span>
                        <span className="block text-sm font-medium text-foreground">{type.name}</span>
                        {type.description ? (
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{type.description}</span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <Clock className="size-3.5" aria-hidden="true" />
                        {type.durationMinutes} min
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : null}

          {step === "when" && selectedType ? (
            <div>
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-foreground">{selectedType.name}</h2>
                <Button variant="ghost" size="sm" onClick={() => setStep("type")}>
                  Change
                </Button>
              </div>

              {loadingSlots ? (
                <p className="mt-8 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  Loading real availability…
                </p>
              ) : slotsError ? (
                <p className="mt-6 rounded-lg border border-danger-200 bg-danger-50 p-3 text-sm text-danger-700">{slotsError}</p>
              ) : (
                <div className="mt-4 grid gap-6 sm:grid-cols-[200px_1fr]">
                  <div className="max-h-72 space-y-1 overflow-y-auto pr-1" role="radiogroup" aria-label="Pick a day">
                    {days.filter((day) => day.slots.length > 0).length === 0 ? (
                      <p className="text-sm text-muted-foreground">No open times in the next two weeks.</p>
                    ) : (
                      days
                        .filter((day) => day.slots.length > 0)
                        .map((day) => {
                          const parsed = parseDayKey(day.dayKey);
                          const label = parsed
                            ? formatInZone(new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12)), "UTC", {
                                weekday: "short",
                                month: "short",
                                day: "numeric",
                              })
                            : day.dayKey;
                          return (
                            <button
                              key={day.dayKey}
                              type="button"
                              role="radio"
                              aria-checked={selectedDay === day.dayKey}
                              onClick={() => setSelectedDay(day.dayKey)}
                              className={cn(
                                "w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                                selectedDay === day.dayKey
                                  ? "border-brand-500 bg-brand-50 font-medium text-brand-700"
                                  : "text-foreground hover:bg-surface",
                              )}
                            >
                              {label}
                              <span className="block text-xs text-subtle-foreground">{day.slots.length} times</span>
                            </button>
                          );
                        })
                    )}
                  </div>
                  <div className="max-h-72 overflow-y-auto" role="radiogroup" aria-label="Pick a time">
                    {selectedDaySlots.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Pick a day with open times.</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {selectedDaySlots.map((slot) => (
                          <button
                            key={slot.startUtc}
                            type="button"
                            role="radio"
                            aria-checked={selectedSlot?.startUtc === slot.startUtc}
                            onClick={() => {
                              setSelectedSlot(slot);
                              setStep("details");
                            }}
                            className="rounded-lg border px-3 py-2 text-sm text-foreground transition-colors hover:border-brand-300 hover:bg-brand-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                          >
                            {formatInZone(new Date(slot.startUtc), guestTimeZone, {
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {error ? <p className="mt-4 text-sm text-danger-600">{error}</p> : null}
            </div>
          ) : null}

          {step === "details" && selectedType && selectedSlot ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-foreground">Your details</h2>
                <Button type="button" variant="ghost" size="sm" onClick={() => setStep("when")}>
                  Back
                </Button>
              </div>
              <div className="mt-4 rounded-xl border bg-surface p-4 text-sm">
                <p className="font-medium text-foreground">{selectedType.name}</p>
                <p className="mt-1 text-muted-foreground">
                  {formatInZone(new Date(selectedSlot.startUtc), guestTimeZone, {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                    timeZoneName: "short",
                  })}{" "}
                  ({guestTimeZone.replace(/_/g, " ")})
                </p>
              </div>
              <div className="mt-4 grid gap-4">
                <Field label="Your name" htmlFor="guest-name" required>
                  <Input
                    id="guest-name"
                    value={guestName}
                    onChange={(event) => setGuestName(event.target.value)}
                    required
                    maxLength={120}
                    autoComplete="name"
                  />
                </Field>
                <Field label="Email" htmlFor="guest-email" required>
                  <Input
                    id="guest-email"
                    type="email"
                    value={guestEmail}
                    onChange={(event) => setGuestEmail(event.target.value)}
                    required
                    maxLength={200}
                    autoComplete="email"
                  />
                </Field>
                {questions.map((question) => (
                  <Field
                    key={question.id}
                    label={question.label}
                    htmlFor={`q-${question.id}`}
                    required={question.required}
                  >
                    <textarea
                      id={`q-${question.id}`}
                      value={answers[question.id] ?? ""}
                      onChange={(event) => setAnswers((current) => ({ ...current, [question.id]: event.target.value }))}
                      rows={2}
                      maxLength={2000}
                      required={question.required}
                      className="field-input min-h-16 w-full rounded-lg border border-border-strong bg-background px-3 py-2 text-sm text-foreground shadow-xs placeholder:text-subtle-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                    />
                  </Field>
                ))}
                {/* Honeypot — humans never see or fill this. */}
                <input
                  type="text"
                  name="company"
                  value={company}
                  onChange={(event) => setCompany(event.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  className="absolute size-0 opacity-0"
                />
              </div>
              {error ? <p className="mt-4 text-sm text-danger-600">{error}</p> : null}
              <Button type="submit" className="mt-6 w-full" disabled={submitting}>
                {submitting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <CalendarCheck2 aria-hidden="true" />}
                Confirm booking
              </Button>
            </form>
          ) : null}

          {step === "done" && confirmation ? (
            <div className="text-center">
              <span className="mx-auto flex size-12 items-center justify-center rounded-full border border-success-200 bg-success-50 text-success-700">
                <CalendarCheck2 className="size-6" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-lg font-semibold text-foreground">You&apos;re booked</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {selectedType?.name} with {profile.name} —{" "}
                {formatInZone(new Date(confirmation.when), guestTimeZone, {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                  timeZoneName: "short",
                })}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">A confirmation with the details and a manage link is on its way to {guestEmail}.</p>
              {confirmation.manageToken ? (
                <p className="mt-4 text-sm">
                  <a
                    className="font-medium text-brand-600 underline-offset-4 hover:underline"
                    href={`/book/manage?token=${confirmation.manageToken}`}
                  >
                    Reschedule or cancel
                  </a>
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <p className="mt-8 text-xs text-subtle-foreground">Powered by MeetingOS — scheduling that respects your time.</p>
    </main>
  );
}
