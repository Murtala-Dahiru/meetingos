"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { createMeetingDraftFromConversationAction, suggestTimesAction } from "@/app/(app)/calendar/actions";
import { Labelled } from "@/components/inbox/follow-up-dialog";
import { RecipientField } from "@/components/inbox/recipient-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { LocalTime } from "@/components/ui/local-time";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { displayZone, fromLocalInput, toLocalInput } from "@/lib/display-clock";
import { addressOf, findInvalidAddresses, splitAddresses } from "@/lib/inbox/addresses";
import type { ConversationDetail } from "@/lib/inbox/model";
import type { SuggestTimesResult } from "@/lib/server/calendar/suggest";

const DURATIONS = [15, 30, 45, 60, 90];

function peopleIn(conversation: ConversationDetail): string[] {
  const own = conversation.accountEmailAddress.toLowerCase();
  const emails = conversation.messages.flatMap((message) => [message.from, ...message.to, ...message.cc].map((person) => person.email.toLowerCase()));
  return [...new Set(emails)].filter((email) => email && email !== own).slice(0, 20);
}

/** Review and edit first; nothing reaches the calendar before "Create". */
export function ScheduleMeetingDialog({ conversation, onClose }: { conversation: ConversationDetail; onClose: () => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const [title, setTitle] = React.useState(() => conversation.subject.replace(/^((re|fwd?):\s*)+/i, "") || "Meeting");
  const [people, setPeople] = React.useState(() => peopleIn(conversation));
  const [pending, setPending] = React.useState("");
  // Empty until an open time is known, unless the user is faster.
  const [start, setStart] = React.useState("");
  const [open, setOpen] = React.useState<{ key: string; result: SuggestTimesResult | null } | null>(null);
  const [minutes, setMinutes] = React.useState("30");
  const [agenda, setAgenda] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [zone] = React.useState(displayZone);

  const wanted = `${minutes}|${people.map(addressOf).join(",")}`;
  React.useEffect(() => {
    let current = true;
    const [length, addresses] = wanted.split("|") as [string, string];
    const participants = addresses ? addresses.split(",").map((emailAddress) => ({ emailAddress })) : [];
    suggestTimesAction({ durationMinutes: Number(length), timeZone: zone, participants, limit: 3 })
      .catch(() => null)
      .then((answer) => {
        if (!current) return;
        const result = answer?.ok ? answer.result : null;
        setOpen({ key: wanted, result });
        const first = result?.slots[0];
        if (first) setStart((value) => value || toLocalInput(new Date(first.startUtc)));
      });
    return () => {
      current = false;
    };
  }, [wanted, zone]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const emails = [...people, ...splitAddresses(pending)];
    const invalid = findInvalidAddresses(emails);
    const date = fromLocalInput(start);
    if (invalid.length > 0) return setError(`Check this address: ${invalid[0]}`);
    if (!date || date.getTime() < Date.now()) return setError("Choose a start time in the future.");
    setSaving(true);
    setError(null);
    const result = await createMeetingDraftFromConversationAction({
      conversationId: conversation.id,
      title: title.trim(),
      participantEmails: emails.map(addressOf),
      agendaItems: agenda.split("\n").map((line) => line.trim()).filter(Boolean),
      startUtc: date.toISOString(),
      durationMinutes: Number(minutes),
      timeZone: zone,
    }).catch(() => ({ ok: false as const, message: "The meeting couldn't be created. Check your connection and try again." }));
    setSaving(false);
    if (!result.ok) return setError(result.message);
    const { eventId } = result;
    toast({
      title: "Tentative meeting created",
      description: "Open it in the calendar to confirm and invite people.",
      variant: "success",
      action: { label: "Open", onClick: () => router.push(`/calendar?event=${eventId}`) },
    });
    router.refresh();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Schedule a meeting</DialogTitle>
          <DialogDescription>Adds a tentative event to your calendar, linked to this conversation. Nobody is invited yet.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Labelled label="Title">
            <Input required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} />
          </Labelled>
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <Labelled label="Starts">
              <Input type="datetime-local" required value={start} onChange={(event) => setStart(event.target.value)} />
            </Labelled>
            <div>
              <span className="mb-1.5 block text-[13px] font-medium text-foreground">Length</span>
              <Select value={minutes} onValueChange={setMinutes}>
                <SelectTrigger aria-label="Length">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DURATIONS.map((value) => (
                    <SelectItem key={value} value={String(value)}>
                      {value} min
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="!mt-1.5 text-caption text-subtle-foreground">{zone.replace(/_/g, " ")} time</p>
          <div aria-live="polite">
            <span className="mb-1.5 block text-[13px] font-medium text-foreground">Open times</span>
            {open?.key !== wanted ? (
              <p className="text-[13px] text-muted-foreground">Checking your calendar</p>
            ) : open.result?.slots.length ? (
              <>
                <div className="flex flex-wrap gap-2">
                  {open.result.slots.map((slot) => {
                    const value = toLocalInput(new Date(slot.startUtc));
                    return (
                      <Button key={slot.startUtc} size="sm" variant="outline" aria-pressed={value === start} className="aria-pressed:border-foreground" onClick={() => setStart(value)}>
                        <LocalTime iso={slot.startUtc} options={{ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }} />
                      </Button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-caption text-subtle-foreground">{open.result.note}</p>
              </>
            ) : (
              <p className="text-[13px] text-muted-foreground">{open.result ? "No open time in the next 7 days." : "Your open times couldn't be checked."}</p>
            )}
          </div>
          <div className="rounded-lg border border-border-strong [&>div]:border-b-0 [&>div]:px-3">
            <RecipientField label="People" values={people} pending={pending} onChange={setPeople} onPendingChange={setPending} />
          </div>
          <Labelled label="Agenda (one item per line)">
            <Textarea value={agenda} maxLength={4000} onChange={(event) => setAgenda(event.target.value)} />
          </Labelled>
          {error ? (
            <p role="alert" className="text-[13px] text-danger-700">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={saving} disabled={!title.trim()}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
