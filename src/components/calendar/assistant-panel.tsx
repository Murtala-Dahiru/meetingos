"use client";

/**
 * Smart scheduling assistant — natural-language requests ("30 minutes with
 * Sarah next Tuesday afternoon"), resolved against real contacts, with
 * suggested times from the availability engine. Every suggestion carries
 * its reason and its availability basis; the user confirms before anything
 * is created.
 */

import * as React from "react";
import { CalendarCheck2, Loader2, Sparkles, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatInZone } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";

export interface AssistantSuggestion {
  startUtc: string;
  endUtc: string;
  reasons: string[];
}

export interface AssistantIntentView {
  title: string | null;
  durationMinutes: number | null;
  participantEmails: string[];
  participantNames: string[];
  dateHint: {
    weekday?: string;
    daysFromNow?: number;
    partOfDay?: string;
  };
  interpretation: string;
  engine: "llm" | "extractive";
}

export function AssistantPanel({
  onUseSuggestion,
  timeZone,
  parse,
}: {
  onUseSuggestion: (suggestion: { startUtc: string; endUtc: string; title: string | null; participantEmails: string[] }) => void;
  timeZone: string;
  parse: (
    text: string,
  ) => Promise<
    | { ok: true; intent: AssistantIntentView; suggestions: { slots: AssistantSuggestion[]; availabilityBasis: string; note: string } }
    | { ok: false; message: string }
  >;
}) {
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<{
    intent: AssistantIntentView;
    slots: AssistantSuggestion[];
    availabilityBasis: string;
    note: string;
  } | null>(null);

  async function run() {
    if (text.trim().length < 4) {
      setError("Describe the meeting you want to schedule.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await parse(text);
      if (!response.ok) {
        setError(response.message);
        setResult(null);
        return;
      }
      setResult({
        intent: response.intent,
        slots: response.suggestions.slots,
        availabilityBasis: response.suggestions.availabilityBasis,
        note: response.suggestions.note,
      });
    } catch {
      setError("The assistant could not run — try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border bg-background" aria-label="Scheduling assistant">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <Sparkles className="size-4 text-brand-500" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-foreground">Scheduling assistant</h2>
        <span className="ml-auto text-[11px] text-subtle-foreground">Confirms before anything is booked</span>
      </div>
      <div className="p-4">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          <Input
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="30 minutes with Sarah next Tuesday afternoon"
            aria-label="Describe the meeting"
            maxLength={300}
          />
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Wand2 aria-hidden="true" />}
            Plan
          </Button>
        </form>

        {error ? <p className="mt-3 text-sm text-danger-600">{error}</p> : null}

        {result ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-lg border bg-surface/60 p-3">
              <p className="text-sm text-foreground">{result.intent.interpretation}</p>
              <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                {result.intent.title ? (
                  <span className="rounded-full border bg-background px-2 py-0.5 text-muted-foreground">
                    “{result.intent.title}”
                  </span>
                ) : null}
                {result.intent.durationMinutes ? (
                  <span className="rounded-full border bg-background px-2 py-0.5 text-muted-foreground">
                    {result.intent.durationMinutes} min
                  </span>
                ) : null}
                {result.intent.participantEmails.map((email) => (
                  <span key={email} className="rounded-full border bg-background px-2 py-0.5 text-muted-foreground">
                    {email}
                  </span>
                ))}
                {result.intent.dateHint.weekday ? (
                  <span className="rounded-full border bg-background px-2 py-0.5 capitalize text-muted-foreground">
                    {result.intent.dateHint.weekday}
                    {result.intent.dateHint.partOfDay ? ` ${result.intent.dateHint.partOfDay}` : ""}
                  </span>
                ) : null}
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5",
                    result.availabilityBasis === "full"
                      ? "bg-success-50 text-success-700"
                      : "bg-warning-50 text-warning-700",
                  )}
                >
                  {result.availabilityBasis === "full" ? "Full availability" : "Partial availability"}
                </span>
              </div>
              {result.note ? <p className="mt-2 text-xs leading-relaxed text-subtle-foreground">{result.note}</p> : null}
            </div>

            {result.slots.length === 0 ? (
              <p className="text-sm text-muted-foreground">No verified openings found — nothing is suggested.</p>
            ) : (
              <ul className="space-y-1.5">
                {result.slots.slice(0, 5).map((slot) => (
                  <li key={slot.startUtc}>
                    <button
                      type="button"
                      onClick={() =>
                        onUseSuggestion({
                          startUtc: slot.startUtc,
                          endUtc: slot.endUtc,
                          title: result.intent.title,
                          participantEmails: result.intent.participantEmails,
                        })
                      }
                      className="w-full rounded-lg border px-3 py-2 text-left transition-colors hover:border-brand-300 hover:bg-brand-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {formatInZone(new Date(slot.startUtc), timeZone, {
                            weekday: "short",
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                        <CalendarCheck2 className="size-4 text-brand-500" aria-hidden="true" />
                      </span>
                      <span className="mt-0.5 block text-xs text-subtle-foreground">{slot.reasons[0]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <p className="mt-3 text-xs leading-relaxed text-subtle-foreground">
            Times come from your real calendar and availability rules — participants outside your organization are
            labeled unverifiable.
          </p>
        )}
      </div>
    </section>
  );
}
