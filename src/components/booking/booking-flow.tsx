"use client";

import * as React from "react";
import { ArrowLeft, CalendarPlus, Check, ChevronRight, Clock3, Download, Hourglass, KeyRound, MapPin, Video } from "lucide-react";
import { dayText, durationText, timeRange, zoneName, type Clock } from "@/components/calendar/format";
import { Avatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { dayKeyInZone } from "@/lib/calendar/tz";
import { validateEmail } from "@/lib/validation";
import { routes } from "@/lib/routes";
import type { BookingConfirmation, BookingQuestion, PublicBookingProfile, PublicMeetingType } from "@/lib/server/booking/service";
import { useGuestClock } from "./guest-clock";
import { TimePicker, type Slot, type SlotDays } from "./time-picker";

/**
 * What a guest goes through: choose a type, choose a time, say who they are.
 * Open times are a preview; the server decides again when they confirm.
 */

export function whenLines(slot: Slot, clock: Clock): [day: string, time: string] {
  return [
    dayText(dayKeyInZone(new Date(slot.startUtc), clock.zone), { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
    `${timeRange(slot, clock)}, ${zoneName(clock.zone)} time`,
  ];
}

function TypeFacts({ type }: { type: PublicMeetingType }) {
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
      <span className="inline-flex items-center gap-1.5">
        <Clock3 aria-hidden="true" /> {durationText(type.durationMinutes)}
      </span>
      {type.hasVideo ? (
        <span className="inline-flex items-center gap-1.5">
          <Video aria-hidden="true" /> Video call
        </span>
      ) : null}
      {type.location ? (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <MapPin aria-hidden="true" /> <span className="break-words">{type.location}</span>
        </span>
      ) : null}
    </span>
  );
}

function googleCalendarUrl(confirmation: BookingConfirmation): string {
  const stamp = (iso: string) => iso.replace(/[-:]|\.\d{3}/g, "");
  const query = new URLSearchParams({
    action: "TEMPLATE",
    text: `${confirmation.meetingTypeName} with ${confirmation.organizerName}`,
    dates: `${stamp(confirmation.eventStartUtc)}/${stamp(confirmation.eventEndUtc)}`,
  });
  const place = confirmation.joinUrl ?? confirmation.location;
  if (place) query.set("location", place);
  return `https://calendar.google.com/calendar/render?${query}`;
}

type SlotsReply = { ok: true; days: SlotDays; questions: BookingQuestion[]; description: string; location: string } | { ok: false; code?: string; message: string };

export function BookingFlow({ profile, initialType, embedded = false }: { profile: PublicBookingProfile; initialType: string | null; embedded?: boolean }) {
  const { clock, setZone } = useGuestClock();
  const only = profile.meetingTypes.length === 1 ? profile.meetingTypes[0]! : null;
  const [type, setType] = React.useState<PublicMeetingType | null>(profile.meetingTypes.find((item) => item.slug === initialType) ?? only);
  const [days, setDays] = React.useState<SlotDays | null>(null);
  const [questions, setQuestions] = React.useState<BookingQuestion[]>([]);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [slot, setSlot] = React.useState<Slot | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [guest, setGuest] = React.useState({ name: "", email: "", trap: "" });
  const [answers, setAnswers] = React.useState<Record<string, string>>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);
  const [confirmation, setConfirmation] = React.useState<BookingConfirmation | null>(null);
  const heading = React.useRef<HTMLHeadingElement>(null);
  // For links that need a code: what was typed, and the code that was right.
  const [codeText, setCodeText] = React.useState("");
  const [codeError, setCodeError] = React.useState<string | null>(null);
  const [code, setCode] = React.useState<string | null>(null);
  // Repeating a request with this key can't book twice.
  const attemptKey = React.useRef("");
  // This page's hold on a time. The server keeps one at a time for each key.
  const holdKey = React.useRef("");
  const [heldUntil, setHeldUntil] = React.useState<number | null>(null);
  const [holdOver, setHoldOver] = React.useState(false);

  const locked = Boolean(type?.needsCode) && code === null;
  const typeSlug = locked ? undefined : type?.slug;
  React.useEffect(() => {
    if (!typeSlug) return;
    const abort = new AbortController();
    const url = `/api/book/${profile.slug}/slots`;
    (code === null
      ? fetch(`${url}?type=${encodeURIComponent(typeSlug)}`, { signal: abort.signal })
      : fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: typeSlug, code }), signal: abort.signal })
    )
      .then((response) => response.json() as Promise<SlotsReply>)
      .then((result) => {
        if (!result.ok) {
          if (result.code !== "code") return setLoadError(result.message);
          setCode(null);
          return setCodeError(result.message);
        }
        if (code !== null) setType((now) => (now ? { ...now, description: result.description, location: result.location } : now));
        setDays(result.days);
        setQuestions(result.questions);
      })
      .catch(() => {
        if (!abort.signal.aborted) setLoadError("Open times couldn't be loaded. Check your connection.");
      });
    return () => abort.abort();
  }, [profile.slug, typeSlug, code, attempt]);

  const stage = confirmation ? "done" : slot ? "details" : locked ? "code" : type ? "time" : "type";
  const firstStage = React.useRef(stage);
  React.useEffect(() => {
    // Moves screen readers and the viewport along with the flow.
    if (firstStage.current === stage) return;
    firstStage.current = stage;
    heading.current?.focus();
  }, [stage]);

  function reload() {
    setDays(null);
    setLoadError(null);
    setAttempt((value) => value + 1);
  }

  /** Asks to keep the time while they type. Without an answer they just go on. */
  async function hold(next: Slot, slug: string) {
    holdKey.current ||= crypto.randomUUID();
    setHeldUntil(null);
    setHoldOver(false);
    const attemptOf = attemptKey.current;
    const response = await fetch(`/api/book/${profile.slug}/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "hold", holdKey: holdKey.current, meetingTypeSlug: slug, slotStartUtc: next.startUtc, slotEndUtc: next.endUtc, code: code ?? undefined }),
    }).catch(() => null);
    const result = (await response?.json().catch(() => null)) as { ok: true; heldUntil: string | null } | { ok: false; code?: string; message: string } | null;
    // They may have gone back or chosen another time meanwhile.
    if (!result || attemptKey.current !== attemptOf) return;
    if (result.ok) return setHeldUntil(result.heldUntil ? Date.parse(result.heldUntil) : null);
    if (result.code !== "conflict") return;
    attemptKey.current = "";
    setNotice(result.message);
    setSlot(null);
    reload();
  }

  const release = React.useCallback(() => {
    if (!holdKey.current) return;
    const body = JSON.stringify({ action: "release", holdKey: holdKey.current });
    holdKey.current = "";
    void fetch(`/api/book/${profile.slug}/hold`, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
  }, [profile.slug]);

  React.useEffect(() => {
    // Closing the page gives the time back at once.
    window.addEventListener("pagehide", release);
    return () => window.removeEventListener("pagehide", release);
  }, [release]);

  React.useEffect(() => {
    if (heldUntil === null) return;
    const timer = window.setTimeout(() => {
      setHeldUntil(null);
      setHoldOver(true);
    }, Math.max(0, heldUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [heldUntil]);

  function choose(next: PublicMeetingType | null) {
    if (next?.slug !== type?.slug) {
      setDays(null);
      setQuestions([]);
      setAnswers({});
    }
    setLoadError(null);
    setNotice(null);
    setType(next);
    if (!embedded) window.history.replaceState(null, "", next ? `?type=${next.slug}` : window.location.pathname);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!type || !slot || !clock || saving) return;
    const found: Record<string, string> = {};
    if (!guest.name.trim()) found.name = "Enter your name.";
    const emailError = validateEmail(guest.email);
    if (emailError) found.email = emailError;
    for (const question of questions) {
      if (question.required && !answers[question.id]?.trim()) found[question.id] = "Please answer this.";
    }
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) return document.getElementById(`guest-${first}`)?.focus();

    setSaving(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/book/${profile.slug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingTypeSlug: type.slug,
          slotStartUtc: slot.startUtc,
          slotEndUtc: slot.endUtc,
          guestName: guest.name.trim(),
          guestEmail: guest.email.trim(),
          guestTimeZone: clock.zone,
          answers: questions.map((question) => ({ questionId: question.id, answer: answers[question.id] ?? "" })),
          trap: guest.trap,
          holdKey: holdKey.current || undefined,
          code: code ?? undefined,
          idempotencyKey: attemptKey.current,
        }),
      });
      const result = (await response.json()) as ({ ok: true } & BookingConfirmation) | { ok: false; code?: string; message: string };
      if (result.ok) {
        // A late answer about the hold no longer matters.
        attemptKey.current = "";
        holdKey.current = "";
        setHeldUntil(null);
        return setConfirmation(result);
      }
      setNotice(result.message);
      if (result.code === "conflict") {
        // Someone else was faster. What they typed stays for the next time.
        attemptKey.current = "";
        release();
        setSlot(null);
        reload();
      }
    } catch {
      setNotice("We couldn't reach the server, so we don't know if this went through. Check your connection and try again; you won't be booked twice.");
    } finally {
      setSaving(false);
    }
  }

  const notices = (
    <div role="alert">
      {notice ? <p className="mb-5 rounded-lg border border-warning-200 bg-warning-50 px-3 py-2.5 text-body text-warning-700">{notice}</p> : null}
    </div>
  );
  const headingClass = "text-title-3 font-semibold outline-none";

  return (
    <div className="grid md:grid-cols-[17rem_minmax(0,1fr)]">
      <header className="border-b p-6 md:border-b-0 md:border-r md:p-8">
        <Avatar name={profile.name} src={profile.avatarUrl ?? undefined} size="xl" />
        <h1 className="mt-4 text-title-2 font-semibold text-balance">{profile.heading}</h1>
        <p className="mt-2 text-body">{profile.name}</p>
        {profile.title || type?.organizationName || profile.organizationName ? (
          <p className="text-body text-muted-foreground">{[profile.title, type?.organizationName ?? profile.organizationName].filter(Boolean).join(", ")}</p>
        ) : null}
        {profile.bio && stage === "type" ? <p className="mt-4 whitespace-pre-line text-body text-muted-foreground">{profile.bio}</p> : null}
        {type && stage !== "type" ? (
          <div className="mt-6 border-t pt-5">
            <p className="text-body font-semibold">{type.name}</p>
            <div className="mt-1.5">
              <TypeFacts type={type} />
            </div>
            {type.description ? <p className="mt-3 whitespace-pre-line text-body text-muted-foreground">{type.description}</p> : null}
            {slot && clock ? (
              <p className="mt-4 border-l-2 border-brand-600 pl-3 text-body">
                <span className="block font-semibold">{whenLines(slot, clock)[0]}</span>
                {whenLines(slot, clock)[1]}
              </p>
            ) : null}
          </div>
        ) : null}
      </header>

      <section className="min-w-0 p-6 md:p-8">
        {stage === "type" ? (
          <>
            <h2 ref={heading} tabIndex={-1} className={headingClass}>
              {profile.meetingTypes.length ? "What would you like to meet about?" : "Nothing to book"}
            </h2>
            {profile.meetingTypes.length === 0 ? (
              <p className="mt-3 text-body text-muted-foreground">{profile.name} isn&apos;t taking bookings right now.</p>
            ) : (
              <ul className="mt-3 divide-y border-y">
                {profile.meetingTypes.map((item) => (
                  <li key={item.slug}>
                    <button
                      type="button"
                      onClick={() => choose(item)}
                      className="group flex w-full items-center gap-4 py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-subtitle font-semibold group-hover:text-brand-600">{item.name}</span>
                        {item.description ? <span className="mt-0.5 line-clamp-2 text-body text-muted-foreground">{item.description}</span> : null}
                        <span className="mt-1.5 block">
                          <TypeFacts type={item} />
                        </span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}

        {stage === "code" ? (
          <form
            className="max-w-sm"
            onSubmit={(event) => {
              event.preventDefault();
              if (!codeText.trim()) return setCodeError("Enter the code from your host.");
              setCodeError(null);
              setDays(null);
              setLoadError(null);
              setCode(codeText.trim());
            }}
          >
            <KeyRound className="size-5 text-subtle-foreground" aria-hidden="true" />
            <h2 ref={heading} tabIndex={-1} className={`mt-3 ${headingClass}`}>
              Enter your access code
            </h2>
            <p className="mb-5 mt-1 text-body text-muted-foreground">{profile.name} shares this link with a code.</p>
            <Field label="Access code" htmlFor="guest-code" error={codeError}>
              <Input value={codeText} maxLength={60} autoComplete="off" autoCapitalize="none" onChange={(event) => setCodeText(event.target.value)} />
            </Field>
            <Button type="submit" className="mt-4">
              Continue
            </Button>
          </form>
        ) : null}

        {stage === "time" ? (
          <>
            {notices}
            <div className="mb-5 flex items-center gap-2">
              {only ? null : (
                <Button variant="ghost" size="icon-sm" className="-ml-2" aria-label="Choose another meeting" onClick={() => choose(null)}>
                  <ArrowLeft aria-hidden="true" />
                </Button>
              )}
              <h2 ref={heading} tabIndex={-1} className={headingClass}>
                Choose a time
              </h2>
            </div>
            {loadError ? (
              <div role="alert">
                <p className="text-body text-muted-foreground">{loadError}</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={reload}>
                  Try again
                </Button>
              </div>
            ) : (
              <TimePicker
                days={days}
                clock={clock}
                onZone={setZone}
                onPick={(next) => {
                  setNotice(null);
                  attemptKey.current = crypto.randomUUID();
                  setSlot(next);
                  if (type) void hold(next, type.slug);
                }}
              />
            )}
          </>
        ) : null}

        {stage === "details" ? (
          <form onSubmit={submit} noValidate>
            {notices}
            <div className="mb-5 flex items-center gap-2">
              <Button type="button" variant="ghost" size="icon-sm" className="-ml-2" aria-label="Choose another time" disabled={saving} onClick={() => { attemptKey.current = ""; release(); setSlot(null); }}>
                <ArrowLeft aria-hidden="true" />
              </Button>
              <h2 ref={heading} tabIndex={-1} className={headingClass}>
                Your details
              </h2>
            </div>
            {(heldUntil !== null || holdOver) && clock ? (
              <p role="status" className="-mt-3 mb-5 text-body text-muted-foreground">
                {heldUntil !== null
                  ? "We're keeping this time for you for 10 minutes."
                  : "We no longer keep this time for you. You can still book it if nobody else has."}
              </p>
            ) : null}
            <div className="max-w-md space-y-4">
              <Field label="Name" htmlFor="guest-name" error={errors.name} required>
                <Input value={guest.name} maxLength={120} autoComplete="name" onChange={(event) => setGuest({ ...guest, name: event.target.value })} />
              </Field>
              <Field label="Email" htmlFor="guest-email" error={errors.email} required>
                <Input type="email" value={guest.email} maxLength={200} autoComplete="email" onChange={(event) => setGuest({ ...guest, email: event.target.value })} />
              </Field>
              {questions.map((question) => (
                <Field key={question.id} label={question.label} htmlFor={`guest-${question.id}`} error={errors[question.id]} required={question.required} optional={!question.required}>
                  {question.kind === "paragraph" ? (
                    <Textarea value={answers[question.id] ?? ""} maxLength={2000} onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })} />
                  ) : (
                    <Input value={answers[question.id] ?? ""} maxLength={500} onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })} />
                  )}
                </Field>
              ))}
              {/* Left empty by people, filled in by simple bots. */}
              <input
                type="text"
                name="mo-trap"
                value={guest.trap}
                onChange={(event) => setGuest({ ...guest, trap: event.target.value })}
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                className="absolute size-0 opacity-0"
              />
              <Button type="submit" size="lg" className="w-full sm:w-auto" loading={saving}>
                {type?.requiresApproval ? "Send request" : "Confirm booking"}
              </Button>
              {type?.requiresApproval ? <p className="text-caption text-muted-foreground">{profile.name} confirms each booking. Your time is held until they answer.</p> : null}
              <p className="text-caption text-muted-foreground">
                {profile.name} receives what you enter here and your time zone.{" "}
                <a href={routes.privacy} target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-foreground">
                  Privacy
                </a>
              </p>
            </div>
          </form>
        ) : null}

        {confirmation && clock ? (
          <div>
            <span className={`flex size-9 items-center justify-center rounded-full ${confirmation.status === "pending" ? "bg-surface-strong text-foreground" : "bg-success-600 text-background"}`}>
              {confirmation.status === "pending" ? <Hourglass className="size-5" aria-hidden="true" /> : <Check className="size-5" aria-hidden="true" />}
            </span>
            <h2 ref={heading} tabIndex={-1} className="mt-4 text-title-2 font-semibold outline-none">
              {confirmation.status === "pending" ? `Your request is with ${confirmation.organizerName}` : `You're booked with ${confirmation.organizerName}`}
            </h2>
            <p className="mt-2 text-body text-muted-foreground">
              {confirmation.guestEmailStatus === "sent"
                ? confirmation.status === "pending"
                  ? `The time is held for you. You'll get an email at ${guest.email.trim()} when it is answered.`
                  : `The details are on their way to ${guest.email.trim()}.`
                : confirmation.status === "pending"
                  ? "The time is held for you. We can't email you, so save the page behind the button below: it shows the answer."
                  : "We couldn't send you an email, so save this page's details now. The link below is the only way to change the booking yourself."}
            </p>
            <dl className="mt-5 grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 border-y py-4 text-body [&_dd]:min-w-0 [&_dd]:break-words [&_dt]:text-muted-foreground">
              <dt>What</dt>
              <dd>
                {confirmation.meetingTypeName}, {durationText((Date.parse(confirmation.eventEndUtc) - Date.parse(confirmation.eventStartUtc)) / 60_000)}
              </dd>
              <dt>When</dt>
              <dd>
                <span className="block font-semibold">{whenLines({ startUtc: confirmation.eventStartUtc, endUtc: confirmation.eventEndUtc }, clock)[0]}</span>
                {whenLines({ startUtc: confirmation.eventStartUtc, endUtc: confirmation.eventEndUtc }, clock)[1]}
              </dd>
              <dt>Host</dt>
              <dd>{confirmation.organizerName}</dd>
              <dt>Guest</dt>
              <dd>
                {guest.name.trim()}, {guest.email.trim()}
              </dd>
              {confirmation.location ? (
                <>
                  <dt>Where</dt>
                  <dd>{confirmation.location}</dd>
                </>
              ) : null}
              {confirmation.joinUrl ? (
                <>
                  <dt>Join</dt>
                  <dd>
                    <a href={confirmation.joinUrl} className="break-all font-medium text-brand-600 underline-offset-4 hover:underline">
                      {confirmation.joinUrl}
                    </a>
                    <span className="block text-caption text-muted-foreground">Opens in your browser. You need no account.</span>
                  </dd>
                </>
              ) : null}
            </dl>
            {confirmation.confirmationMessage ? <p className="mt-4 whitespace-pre-line text-body">{confirmation.confirmationMessage}</p> : null}
            {confirmation.linkPending ? (
              <p role="status" className="mt-4 rounded-lg border border-warning-200 bg-warning-50 px-3 py-2.5 text-body text-warning-700">
                Your time is booked, but the video link isn&apos;t ready yet. {confirmation.guestEmailStatus === "sent" ? "We'll email it to you." : "It will appear under “Reschedule or cancel” below."}
              </p>
            ) : null}
            <div className="mt-6 flex flex-wrap gap-2">
              {confirmation.status === "pending" ? null : (
                <>
                  <a href={confirmation.icsUrl} className={buttonVariants({ variant: "primary" })}>
                    <Download aria-hidden="true" /> Add to calendar
                  </a>
                  <a href={googleCalendarUrl(confirmation)} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
                    <CalendarPlus aria-hidden="true" /> Google Calendar
                  </a>
                </>
              )}
              {/* This page can't be shown inside another site, so it opens on its own. */}
              <a
                href={`/book/manage?token=${confirmation.manageToken}`}
                target={embedded ? "_blank" : undefined}
                rel={embedded ? "noreferrer" : undefined}
                className={buttonVariants({ variant: confirmation.status === "pending" ? "outline" : "ghost" })}
              >
                {confirmation.status === "pending" ? "Change or withdraw" : "Reschedule or cancel"}
              </a>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
