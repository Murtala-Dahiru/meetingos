"use client";

/**
 * Event details drawer — the premium detail panel: full event information,
 * participants with real RSVP states (provider-confirmed labeled), join and
 * edit/cancel/duplicate actions, related conversation link, and the AI
 * preparation panel (agenda generation + prep summary, grounded only).
 */

import * as React from "react";
import Link from "next/link";
import {
  CalendarClock,
  Copy,
  ExternalLink,
  Globe2,
  Link2,
  Loader2,
  MapPin,
  PencilLine,
  Repeat,
  Sparkles,
  Trash2,
  Users,
  Video,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Drawer, DrawerBody, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { useToast } from "@/components/ui/toast";
import { MEETING_KIND_LABELS, RSVP_LABELS, type CalendarEventView } from "@/lib/calendar/model";
import { formatInZone } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";

export interface EventDrawerActions {
  onEdit: (event: CalendarEventView) => void;
  onCancel: (event: CalendarEventView) => void;
  onDelete: (event: CalendarEventView) => void;
  onDuplicate: (event: CalendarEventView) => void;
  onRsvp: (event: CalendarEventView, response: "accepted" | "declined" | "tentative") => void;
  onGenerateAgenda: (event: CalendarEventView) => void;
  busy: string | null;
}

export function EventDrawer({
  event,
  displayTimeZone,
  actions,
  onClose,
}: {
  event: CalendarEventView | null;
  displayTimeZone: string;
  actions: EventDrawerActions;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [prep, setPrep] = React.useState<{ summary: string; sections: { label: string; lines: string[] }[] } | null>(null);
  const [prepLoading, setPrepLoading] = React.useState(false);
  const eventId = event?.id;
  const occurrenceKey = event?.occurrenceStartUtc;
  React.useEffect(() => {
    if (eventId) {
      requestAnimationFrame(() => setPrep(null));
    }
  }, [eventId, occurrenceKey]);

  if (!event) return null;

  const start = new Date(event.startUtc);
  const end = new Date(event.endUtc);
  const durationMinutes = Math.round((end.getTime() - start.getTime()) / 60_000);
  const guests = event.participants.filter((participant) => participant.role !== "organizer");
  const myResponse =
    event.organizerEmail && event.participants.find((p) => p.emailAddress === event.organizerEmail)?.rsvp;

  async function loadPrep() {
    if (!event) return;
    setPrepLoading(true);
    try {
      const response = await fetch("/api/calendar/prep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: event.id }),
      });
      const data = (await response.json()) as {
        ok: boolean;
        summary?: string;
        sections?: { label: string; lines: string[] }[];
        message?: string;
      };
      if (!data.ok) throw new Error(data.message ?? "Preparation could not be generated.");
      setPrep({ summary: data.summary ?? "", sections: data.sections ?? [] });
    } catch (cause) {
      toast({
        title: "Preparation unavailable",
        description: cause instanceof Error ? cause.message : "Try again in a moment.",
        variant: "info",
      });
    } finally {
      setPrepLoading(false);
    }
  }

  return (
    <Drawer open={Boolean(event)} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DrawerHeader className="border-b">
        <DrawerTitle className="pr-8 text-lg leading-snug">{event.title}</DrawerTitle>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">{MEETING_KIND_LABELS[event.meetingKind]}</Badge>
          {event.isRecurring ? (
            <Badge variant="outline">
              <Repeat className="size-3" aria-hidden="true" />
              Series
            </Badge>
          ) : null}
          {event.status === "tentative" ? <Badge variant="warning">Tentative</Badge> : null}
          {event.status === "cancelled" ? <Badge variant="danger">Cancelled</Badge> : null}
          {event.isDevelopment ? <Badge variant="outline">Dev sample</Badge> : null}
          {event.source === "booking" ? <Badge variant="outline">Booked</Badge> : null}
        </div>
      </DrawerHeader>
      <DrawerBody className="space-y-6">
        <dl className="space-y-3 text-sm">
          <div className="flex items-start gap-2.5">
            <CalendarClock className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
            <div>
              <dt className="sr-only">When</dt>
              <dd className="text-foreground">
                {formatInZone(start, displayTimeZone, {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                  timeZoneName: "short",
                })}
              </dd>
              <dd className="mt-0.5 text-muted-foreground">
                {formatInZone(end, displayTimeZone, { hour: "numeric", minute: "2-digit", timeZoneName: "short" })} ·{" "}
                {durationMinutes >= 60
                  ? `${Math.floor(durationMinutes / 60)}h${durationMinutes % 60 ? ` ${durationMinutes % 60}m` : ""}`
                  : `${durationMinutes}m`}
              </dd>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <Globe2 className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
            <div>
              <dt className="sr-only">Time zone</dt>
              <dd className="text-muted-foreground">
                {displayTimeZone.replace(/_/g, " ")} (event zone: {event.timeZone.replace(/_/g, " ")})
              </dd>
            </div>
          </div>
          {event.location ? (
            <div className="flex items-start gap-2.5">
              <MapPin className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
              <div>
                <dt className="sr-only">Location</dt>
                <dd className="text-foreground">{event.location}</dd>
              </div>
            </div>
          ) : null}
          {event.meetingRecordId ? (
            <div className="flex items-start gap-2.5">
              <Video className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
              <div>
                <dt className="sr-only">Join</dt>
                <dd>
                  <Link
                    href={`/meetings/join/${event.meetingRecordId}`}
                    className="inline-flex items-center gap-1 font-medium text-brand-600 underline-offset-4 hover:underline"
                  >
                    Join MeetingOS room <Video className="size-3.5" aria-hidden="true" />
                  </Link>
                </dd>
              </div>
            </div>
          ) : null}
          {event.videoUrl ? (
            <div className="flex items-start gap-2.5">
              <Video className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
              <div>
                <dt className="sr-only">Join</dt>
                <dd>
                  <a
                    href={event.videoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-brand-600 underline-offset-4 hover:underline"
                  >
                    Join meeting <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                </dd>
              </div>
            </div>
          ) : event.videoProvider !== "none" ? (
            <div className="flex items-start gap-2.5">
              <Video className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
              <div>
                <dt className="sr-only">Video</dt>
                <dd className="text-muted-foreground">Video: {event.videoProvider} — link pending (no live video service yet)</dd>
              </div>
            </div>
          ) : null}
          {event.organizerName ? (
            <div className="flex items-start gap-2.5">
              <Users className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
              <div>
                <dt className="sr-only">Organizer</dt>
                <dd className="text-foreground">
                  {event.organizerName}
                  <span className="text-subtle-foreground"> (organizer)</span>
                </dd>
              </div>
            </div>
          ) : null}
        </dl>

        {event.description ? (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-subtle-foreground">Description</h3>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{event.description}</p>
          </div>
        ) : null}

        {guests.length > 0 ? (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-subtle-foreground">
              Participants ({guests.length})
            </h3>
            <ul className="mt-2 space-y-1.5">
              {guests.map((participant) => (
                <li key={participant.emailAddress} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate text-foreground">{participant.name}</span>
                    <span className="block truncate text-xs text-subtle-foreground">{participant.emailAddress}</span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                      participant.rsvp === "accepted"
                        ? "border-success-200 bg-success-50 text-success-700"
                        : participant.rsvp === "declined"
                          ? "border-danger-200 bg-danger-50 text-danger-700"
                          : participant.rsvp === "tentative"
                            ? "border-warning-200 bg-warning-50 text-warning-700"
                            : "border-border bg-surface text-subtle-foreground",
                    )}
                  >
                    {RSVP_LABELS[participant.rsvp]}
                    {participant.rsvpSource === "provider" ? " · provider" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {myResponse ? (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-subtle-foreground">Your response</h3>
            <div className="mt-2 flex gap-2">
              {(["accepted", "tentative", "declined"] as const).map((response) => (
                <Button
                  key={response}
                  size="sm"
                  variant={myResponse === response ? "primary" : "outline"}
                  disabled={actions.busy !== null || event.organizerEmail === undefined}
                  onClick={() => actions.onRsvp(event, response)}
                >
                  {RSVP_LABELS[response]}
                </Button>
              ))}
            </div>
          </div>
        ) : null}

        {event.conversationId ? (
          <Link
            href={`/inbox?conversation=${event.conversationId}`}
            className="flex items-center gap-2 rounded-lg border bg-surface p-3 text-sm text-foreground transition-colors hover:bg-surface-strong"
          >
            <Link2 className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              Related conversation: {event.conversationSubject ?? "Open in Inbox"}
            </span>
            <ExternalLink className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" />
          </Link>
        ) : null}

        <div className="rounded-xl border bg-surface/60 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-subtle-foreground">
              <Sparkles className="size-3.5 text-brand-500" aria-hidden="true" />
              Prepare
            </h3>
            <Button
              variant="ghost"
              size="xs"
              disabled={prepLoading}
              onClick={() => {
                setPrep(null);
                void loadPrep();
              }}
            >
              {prepLoading ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
              {prep ? "Regenerate" : "Generate"}
            </Button>
          </div>
          {prep ? (
            <div className="mt-3 space-y-3 text-sm">
              <p className="leading-relaxed text-muted-foreground">{prep.summary}</p>
              {prep.sections.map((section) => (
                <div key={section.label}>
                  <p className="text-xs font-semibold text-foreground">{section.label}</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {section.lines.map((line) => (
                      <li key={line} className="leading-relaxed">
                        {line}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : prepLoading ? (
            <p className="mt-3 text-sm text-muted-foreground">Reading your linked conversations and commitments…</p>
          ) : (
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              A grounded preparation brief from your linked conversation, recent meetings with these participants, and
              open commitments.
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button size="sm" variant="outline" onClick={() => actions.onEdit(event)}>
            <PencilLine aria-hidden="true" />
            Edit
          </Button>
          <Button size="sm" variant="outline" onClick={() => actions.onDuplicate(event)} disabled={actions.busy !== null}>
            <Copy aria-hidden="true" />
            Duplicate
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => actions.onGenerateAgenda(event)}
            disabled={actions.busy !== null}
          >
            <Sparkles aria-hidden="true" />
            Agenda
          </Button>
          <Button size="sm" variant="outline" className="text-danger-600" onClick={() => actions.onCancel(event)}>
            <XCircle aria-hidden="true" />
            Cancel event
          </Button>
          <Button size="sm" variant="ghost" className="text-danger-600" onClick={() => actions.onDelete(event)}>
            <Trash2 aria-hidden="true" />
            Delete
          </Button>
        </div>
      </DrawerBody>
    </Drawer>
  );
}
