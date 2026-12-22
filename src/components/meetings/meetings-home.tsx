"use client";

/**
 * Meetings Home — the premium landing for the Meetings module.
 *
 * Everything here operates on real data: instant meetings create a canonical
 * record + reserve the media room; joining goes through the pre-join screen;
 * upcoming/past come from the user's MeetingRecords; the personal link is
 * the user's stable join route (not an always-on media session).
 */

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarPlus,
  Copy,
  History,
  Link2,
  Loader2,
  Plus,
  Search,
  Video,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";

export interface MeetingHomeItem {
  id: string;
  title: string;
  purpose: string;
  status: string;
  startUtc: string | null;
  agenda: string[];
  participants: { name: string; email: string; rsvp: string }[];
  hasLiveRoom: boolean;
  roomStatus: string | null;
}

type Scope = "upcoming" | "recent" | "history";

export function MeetingsHome({
  upcoming,
  past,
  personalJoinPath,
}: {
  upcoming: MeetingHomeItem[];
  past: MeetingHomeItem[];
  personalJoinPath: string;
}) {
  const router = useRouter();
  const [scope, setScope] = React.useState<Scope>("upcoming");
  const [query, setQuery] = React.useState("");
  const [joinDialogOpen, setJoinDialogOpen] = React.useState(false);
  const [scheduleDialogOpen, setScheduleDialogOpen] = React.useState(false);
  const [instantBusy, setInstantBusy] = React.useState(false);
  const [instantError, setInstantError] = React.useState<string | null>(null);

  const [joinCode, setJoinCode] = React.useState("");
  const [joinError, setJoinError] = React.useState<string | null>(null);
  const [personalLink, setPersonalLink] = React.useState(personalJoinPath);

  // Provision the personal room on first visit so the link always works.
  React.useEffect(() => {
    if (personalJoinPath.endsWith("/personal")) {
      void fetch("/api/meetings/personal-room", { method: "POST" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: { ok?: boolean; meeting?: { joinPath?: string } } | null) => {
          if (data?.ok && data.meeting?.joinPath) setPersonalLink(data.meeting.joinPath);
        })
        .catch(() => undefined);
    }
  }, [personalJoinPath]);

  const list = scope === "upcoming" ? upcoming : scope === "recent" ? past.slice(0, 10) : past;
  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.purpose.toLowerCase().includes(q) ||
        m.participants.some((p) => p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)),
    );
  }, [list, query]);

  async function startInstantMeeting() {
    setInstantBusy(true);
    setInstantError(null);
    try {
      const response = await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: `Instant meeting` }),
      });
      const data = (await response.json().catch(() => null)) as
        | { ok: boolean; meeting?: { joinPath: string }; message?: string }
        | null;
      if (data?.ok && data.meeting) {
        router.push(data.meeting.joinPath);
        return;
      }
      setInstantError(data?.message ?? "Couldn't start the meeting. Try again.");
    } catch {
      setInstantError("Couldn't reach the meeting service. Check your connection.");
    } finally {
      setInstantBusy(false);
    }
  }

  function attemptJoinByCode() {
    const code = joinCode.trim();
    if (!code) return;
    // Accept full links or raw ids.
    const parts = code.split("/join/");
    const id = parts.length > 1 ? parts[1]?.split(/[?#]/)[0] ?? code : code;
    setJoinError(null);
    router.push(`/meetings/join/${encodeURIComponent(id)}`);
  }

  const items = filtered;

  return (
    <div className="space-y-6">
      {/* Hero actions */}
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button size="lg" className="gap-2" onClick={() => void startInstantMeeting()} disabled={instantBusy}>
          {instantBusy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Video className="size-4" aria-hidden="true" />}
          {instantBusy ? "Starting…" : "Start instant meeting"}
        </Button>
        <Button size="lg" variant="outline" className="gap-2" onClick={() => setScheduleDialogOpen(true)}>
          <CalendarPlus className="size-4" aria-hidden="true" />
          Schedule meeting
        </Button>
        <Button size="lg" variant="outline" className="gap-2" onClick={() => setJoinDialogOpen(true)}>
          <Link2 className="size-4" aria-hidden="true" />
          Join meeting
        </Button>
      </div>
      {instantError ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {instantError}
        </p>
      ) : null}

      {/* Personal meeting link */}
      <Card>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold">Your personal meeting link</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              A stable link people can use to reach you — it only opens a live room when you start or join it.
            </p>
          </div>
          <CopyLinkField value={personalLink} />
        </CardContent>
      </Card>

      {/* Search + scope */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl
          options={[
            { value: "upcoming", label: "Upcoming" },
            { value: "recent", label: "Recent" },
            { value: "history", label: "History" },
          ]}
          value={scope}
          onValueChange={(value) => setScope(value as Scope)}
        />
        <div className="relative w-full sm:max-w-64">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search meetings…"
            aria-label="Search meetings"
            className="pl-8"
          />
        </div>
      </div>

      {/* List */}
      {items.length === 0 ? (
        <EmptyState
          icon={scope === "upcoming" ? Video : History}
          title={scope === "upcoming" ? "No upcoming meetings" : "No meeting history yet"}
          description={
            scope === "upcoming"
              ? "Start an instant meeting or schedule one — it appears here with its live room."
              : "Meetings you've hosted or joined will show up here after they end."
          }
          actions={            <Button onClick={() => void startInstantMeeting()} disabled={instantBusy}>
              <Plus className="size-4" aria-hidden="true" /> Start a meeting
            </Button>
          }
        />
      ) : (
        <ul className="space-y-3">
          {items.map((meeting) => {
            const live = meeting.hasLiveRoom && meeting.roomStatus === "active";
            return (
              <li key={meeting.id}>
                <Card className="transition-shadow hover:shadow-md">
                  <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate font-semibold">{meeting.title}</h3>
                        {live ? (
                          <Badge className="gap-1 bg-red-500 text-white">
                            <span className="size-1.5 rounded-full bg-white" aria-hidden="true" /> Live
                          </Badge>
                        ) : meeting.status === "cancelled" ? (
                          <Badge variant="warning">Cancelled</Badge>
                        ) : meeting.status === "completed" ? (
                          <Badge variant="neutral">Ended</Badge>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {meeting.startUtc
                          ? new Date(meeting.startUtc).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
                          : "No scheduled time"}
                        {meeting.participants.length > 0
                          ? ` · ${meeting.participants.map((p) => p.name).join(", ")}`
                          : ""}
                      </p>
                      {meeting.purpose ? (
                        <p className="mt-1 line-clamp-1 text-xs text-muted-foreground/80">{meeting.purpose}</p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Link
                        href={`/meetings/join/${meeting.id}`}
                        className={buttonVariants({ variant: live ? "primary" : "outline" })}
                      >
                        {live ? "Join live room" : meeting.status === "completed" ? "Open workspace" : "Pre-join room"}
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {/* Join dialog */}
      <Dialog open={joinDialogOpen} onOpenChange={setJoinDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Join a meeting</DialogTitle>
            <DialogDescription>
              Paste a meeting link or enter a meeting code.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="join-code" className="text-sm font-medium">Meeting link or code</label>
            <Input
              id="join-code"
              value={joinCode}
              onChange={(event) => setJoinCode(event.target.value)}
              placeholder="https://…/meetings/join/… or meeting code"
              onKeyDown={(event) => {
                if (event.key === "Enter") attemptJoinByCode();
              }}
            />
            {joinError ? <p className="text-sm text-red-600">{joinError}</p> : null}
          </div>
          <Button onClick={attemptJoinByCode} disabled={!joinCode.trim()}>
            Open pre-join screen
          </Button>
        </DialogContent>
      </Dialog>

      {/* Schedule dialog */}
      <ScheduleMeetingDialog open={scheduleDialogOpen} onOpenChange={setScheduleDialogOpen} />
    </div>
  );
}

function CopyLinkField({ value }: { value: string }) {
  const [copied, setCopied] = React.useState(false);
  const [absolute, setAbsolute] = React.useState(value);
  React.useEffect(() => {
    const id = window.setTimeout(() => setAbsolute(`${window.location.origin}${value}`), 0);
    return () => window.clearTimeout(id);
  }, [value]);
  return (
    <div className="flex items-center gap-2">
      <code className="max-w-56 truncate rounded-lg bg-surface px-2.5 py-1.5 text-xs">{absolute}</code>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label="Copy personal meeting link"
        onClick={() => {
          void navigator.clipboard?.writeText(absolute).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Plus className="size-4 rotate-45" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      </Button>
    </div>
  );
}

function ScheduleMeetingDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [title, setTitle] = React.useState("");
  const [date, setDate] = React.useState("");
  const [time, setTime] = React.useState("");
  const [durationMinutes, setDurationMinutes] = React.useState(30);
  const [waitingRoom, setWaitingRoom] = React.useState(true);
  const [passcode, setPasscode] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function schedule() {
    setBusy(true);
    setError(null);
    try {
      const startUtc = date && time ? new Date(`${date}T${time}`) : null;
      const response = await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim() || "Scheduled meeting",
          startUtc: startUtc && !Number.isNaN(startUtc.getTime()) ? startUtc.toISOString() : undefined,
          durationMinutes,
          waitingRoomEnabled: waitingRoom,
          passcode: passcode.trim() || undefined,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | { ok: boolean; meeting?: { joinPath: string }; message?: string }
        | null;
      if (data?.ok && data.meeting) {
        onOpenChange(false);
        router.push(data.meeting.joinPath);
        return;
      }
      setError(data?.message ?? "Couldn't schedule the meeting.");
    } catch {
      setError("Couldn't reach the meeting service.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Schedule a meeting</DialogTitle>
          <DialogDescription>
            Creates the meeting record and reserves its video room. It appears on Meetings Home and in Calendar.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="schedule-title" className="text-sm font-medium">Title</label>
            <Input id="schedule-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Weekly sync" maxLength={120} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <label htmlFor="schedule-date" className="text-sm font-medium">Date</label>
              <Input id="schedule-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label htmlFor="schedule-time" className="text-sm font-medium">Time</label>
              <Input id="schedule-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </div>
          <div className="space-y-2">
            <label htmlFor="schedule-duration" className="text-sm font-medium">Duration (minutes)</label>
            <Input
              id="schedule-duration"
              type="number"
              min={5}
              max={480}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value) || 30)}
            />
          </div>
          <label className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">Waiting room for new participants</span>
            <Switch checked={waitingRoom} onCheckedChange={setWaitingRoom} />
          </label>
          <div className="space-y-2">
            <label htmlFor="schedule-passcode" className="text-sm font-medium">Passcode (optional)</label>
            <Input id="schedule-passcode" value={passcode} onChange={(e) => setPasscode(e.target.value)} placeholder="Leave empty for no passcode" maxLength={100} />
          </div>
          {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
          <Button className="w-full" onClick={() => void schedule()} disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            {busy ? "Scheduling…" : "Schedule meeting"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
