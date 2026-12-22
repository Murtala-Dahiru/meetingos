"use client";

/**
 * Scheduling settings — the public booking page identity, availability
 * profiles (weekday working hours with overnight support, buffers, notice,
 * limits), time off, and bookable meeting types. Everything saves through
 * validated server actions.
 */

import * as React from "react";
import Link from "next/link";
import { CalendarClock, Clock, ExternalLink, Loader2, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input, inputControlClass } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { formatInZone, listTimeZones, zonedTimeToUtc } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";
import {
  deleteAvailabilityProfileAction,
  deleteExceptionAction,
  deleteMeetingTypeAction,
  saveAvailabilityProfileAction,
  saveBookingPageAction,
  saveExceptionAction,
  saveMeetingTypeAction,
} from "@/app/(app)/settings/scheduling/actions";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function minutesToLabel(minutes: number): string {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const ampm = hour >= 12 ? "PM" : "AM";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:${String(minute).padStart(2, "0")} ${ampm}`;
}

function timeInputValue(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export interface ProfileView {
  id: string;
  name: string;
  description: string;
  timeZone: string | null;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minimumNoticeHours: number;
  maximumAdvanceDays: number;
  dailyBookingLimit: number | null;
  isDefault: boolean;
  rules: { weekday: number; startMinute: number; endMinute: number }[];
}

export interface MeetingTypeView {
  id: string;
  name: string;
  slug: string;
  description: string;
  durationMinutes: number;
  location: string;
  videoProvider: string;
  availabilityProfileId: string | null;
  questions: { id: string; label: string; required: boolean; kind: string }[];
  confirmationMessage: string;
  cancelNoticeMinutes: number;
  rescheduleNoticeMinutes: number;
  isActive: boolean;
  sortOrder: number;
}

export interface ExceptionView {
  id: string;
  kind: string;
  title: string;
  startUtc: string;
  endUtc: string;
}

export function SchedulingSettingsView({
  preference,
  organizationName,
  profiles,
  meetingTypes,
  exceptions,
}: {
  preference: {
    bookingSlug: string;
    bookingTitle: string;
    bookingHeading: string;
    bookingBio: string;
    timeZone: string;
    showOrganization: boolean;
  };
  organizationName: string | null;
  profiles: ProfileView[];
  meetingTypes: MeetingTypeView[];
  exceptions: ExceptionView[];
}) {
  const { toast } = useToast();

  /* ── Booking page identity ─────────────────────────────────────────── */
  const [slug, setSlug] = React.useState(preference.bookingSlug);
  const [heading, setHeading] = React.useState(preference.bookingHeading);
  const [title, setTitle] = React.useState(preference.bookingTitle);
  const [bio, setBio] = React.useState(preference.bookingBio);
  const [zone, setZone] = React.useState(preference.timeZone);
  const [showOrg, setShowOrg] = React.useState(preference.showOrganization);
  const [savingPage, setSavingPage] = React.useState(false);

  async function savePage() {
    setSavingPage(true);
    try {
      const result = await saveBookingPageAction({
        bookingSlug: slug,
        bookingHeading: heading,
        bookingTitle: title,
        bookingBio: bio,
        timeZone: zone,
        showOrganization: showOrg,
      });
      if (result.ok) toast({ title: "Booking page saved", variant: "success" });
      else toast({ title: "Could not save", description: result.message, variant: "info" });
    } finally {
      setSavingPage(false);
    }
  }

  /* ── Availability profiles ─────────────────────────────────────────── */
  const [editingProfile, setEditingProfile] = React.useState<ProfileView | null>(null);
  const [savingProfile, setSavingProfile] = React.useState(false);

  function newProfile(): ProfileView {
    return {
      id: "",
      name: "",
      description: "",
      timeZone: null,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      minimumNoticeHours: 2,
      maximumAdvanceDays: 30,
      dailyBookingLimit: null,
      isDefault: profiles.length === 0,
      rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 9 * 60, endMinute: 17 * 60 })),
    };
  }

  async function saveProfile(profile: ProfileView) {
    setSavingProfile(true);
    try {
      const result = await saveAvailabilityProfileAction(profile.id || null, {
        name: profile.name,
        description: profile.description,
        timeZone: profile.timeZone ?? undefined,
        bufferBeforeMinutes: profile.bufferBeforeMinutes,
        bufferAfterMinutes: profile.bufferAfterMinutes,
        minimumNoticeHours: profile.minimumNoticeHours,
        maximumAdvanceDays: profile.maximumAdvanceDays,
        dailyBookingLimit: profile.dailyBookingLimit,
        rules: profile.rules,
        isDefault: profile.isDefault,
      });
      if (result.ok) {
        toast({ title: "Availability saved", variant: "success" });
        setEditingProfile(null);
      } else {
        toast({ title: "Could not save", description: result.message, variant: "info" });
      }
    } finally {
      setSavingProfile(false);
    }
  }

  /* ── Time off ──────────────────────────────────────────────────────── */
  const [offDate, setOffDate] = React.useState("");
  const [offKind, setOffKind] = React.useState("time-off");
  const [offTitle, setOffTitle] = React.useState("");
  const [savingOff, setSavingOff] = React.useState(false);

  async function saveTimeOff() {
    if (!offDate) return;
    setSavingOff(true);
    try {
      const startUtc = zonedTimeToUtc(
        {
          year: Number(offDate.slice(0, 4)),
          month: Number(offDate.slice(5, 7)),
          day: Number(offDate.slice(8, 10)),
          hour: 0,
          minute: 0,
        },
        zone,
      ).toISOString();
      const endUtc = new Date(new Date(startUtc).getTime() + 86_400_000).toISOString();
      const result = await saveExceptionAction({ kind: offKind, title: offTitle || offKind, startUtc, endUtc });
      if (result.ok) {
        toast({ title: "Time off saved", variant: "success" });
        setOffDate("");
        setOffTitle("");
      } else {
        toast({ title: "Could not save", description: result.message, variant: "info" });
      }
    } finally {
      setSavingOff(false);
    }
  }

  /* ── Meeting types ─────────────────────────────────────────────────── */
  const [editingType, setEditingType] = React.useState<MeetingTypeView | null>(null);
  const [savingType, setSavingType] = React.useState(false);
  const [questionDraft, setQuestionDraft] = React.useState("");

  function newType(): MeetingTypeView {
    return {
      id: "",
      name: "",
      slug: "",
      description: "",
      durationMinutes: 30,
      location: "",
      videoProvider: "none",
      availabilityProfileId: profiles.find((profile) => profile.isDefault)?.id ?? null,
      questions: [],
      confirmationMessage: "Looking forward to it — a calendar invitation is on its way.",
      cancelNoticeMinutes: 60,
      rescheduleNoticeMinutes: 120,
      isActive: true,
      sortOrder: meetingTypes.length,
    };
  }

  async function saveType(type: MeetingTypeView) {
    setSavingType(true);
    try {
      const result = await saveMeetingTypeAction(type.id || null, {
        name: type.name,
        slug: type.slug,
        description: type.description,
        durationMinutes: type.durationMinutes,
        location: type.location,
        videoProvider: type.videoProvider,
        availabilityProfileId: type.availabilityProfileId,
        questions: type.questions,
        confirmationMessage: type.confirmationMessage,
        cancelNoticeMinutes: type.cancelNoticeMinutes,
        rescheduleNoticeMinutes: type.rescheduleNoticeMinutes,
        isActive: type.isActive,
        sortOrder: type.sortOrder,
      });
      if (result.ok) {
        toast({ title: "Meeting type saved", variant: "success" });
        setEditingType(null);
      } else {
        toast({ title: "Could not save", description: result.message, variant: "info" });
      }
    } finally {
      setSavingType(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-4 pb-12 pt-6 sm:px-6">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Scheduling</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Your public booking page, availability rules, and bookable meeting types.
        </p>
      </header>

      {/* Booking page */}
      <Card>
        <CardHeader>
          <CardTitle>Public booking page</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-surface p-3">
            <span className="text-sm text-muted-foreground">/book/</span>
            <input
              value={slug}
              onChange={(event) => setSlug(event.target.value.toLowerCase())}
              aria-label="Booking link slug"
              className="min-w-40 flex-1 rounded-md border border-border-strong bg-background px-2.5 py-1.5 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
            />
            <Link
              href={`/book/${slug}`}
              target="_blank"
              className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 underline-offset-4 hover:underline"
            >
              Preview <ExternalLink className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Heading" htmlFor="booking-heading">
              <Input id="booking-heading" value={heading} onChange={(event) => setHeading(event.target.value)} maxLength={120} />
            </Field>
            <Field label="Professional title" htmlFor="booking-title">
              <Input id="booking-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder="Product Lead, Northwind" />
            </Field>
          </div>
          <Field label="Short description" htmlFor="booking-bio">
            <textarea
              id="booking-bio"
              value={bio}
              onChange={(event) => setBio(event.target.value)}
              rows={2}
              maxLength={600}
              className="field-input min-h-16 w-full rounded-lg border border-border-strong bg-background px-3 py-2 text-sm text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Booking time zone" htmlFor="booking-zone" description="Working hours and offers use this zone.">
              <Select value={zone} onValueChange={setZone}>
                <SelectTrigger id="booking-zone">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {listTimeZones().map((timeZone) => (
                    <SelectItem key={timeZone} value={timeZone}>
                      {timeZone.replace(/_/g, " ")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
              <div>
                <p className="text-sm font-medium text-foreground">Show organization</p>
                <p className="text-xs text-subtle-foreground">{organizationName ?? "No organization"}</p>
              </div>
              <Switch checked={showOrg} onCheckedChange={setShowOrg} aria-label="Show organization on booking page" />
            </div>
          </div>
          <Button size="sm" disabled={savingPage} onClick={() => void savePage()}>
            {savingPage ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
            Save booking page
          </Button>
        </CardContent>
      </Card>

      {/* Availability profiles */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle>Availability</CardTitle>
          <Button variant="outline" size="sm" onClick={() => setEditingProfile(newProfile())}>
            <Plus aria-hidden="true" />
            New profile
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {profiles.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No availability profiles yet — create one to offer bookable times.
            </p>
          ) : (
            profiles.map((profile) => (
              <div key={profile.id} className="rounded-xl border p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      {profile.name}
                      {profile.isDefault ? (
                        <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700">Default</span>
                      ) : null}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {profile.rules.length} windows · {profile.bufferBeforeMinutes}m/{profile.bufferAfterMinutes}m buffers ·{" "}
                      {profile.minimumNoticeHours}h notice · up to {profile.maximumAdvanceDays} days ahead
                      {profile.dailyBookingLimit ? ` · max ${profile.dailyBookingLimit}/day` : ""}
                      {profile.timeZone ? ` · ${profile.timeZone.replace(/_/g, " ")}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button variant="ghost" size="xs" onClick={() => setEditingProfile(profile)}>
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete ${profile.name}`}
                      onClick={() =>
                        void deleteAvailabilityProfileAction(profile.id).then((result) => {
                          if (result.ok) toast({ title: "Profile deleted", variant: "success" });
                          else toast({ title: "Could not delete", description: result.message, variant: "info" });
                        })
                      }
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-subtle-foreground">
                  {WEEKDAYS.map((label, weekday) => {
                    const dayRules = profile.rules.filter((rule) => rule.weekday === weekday);
                    if (dayRules.length === 0) return null;
                    return (
                      <span key={label}>
                        <span className="font-medium text-muted-foreground">{label.slice(0, 3)}</span>{" "}
                        {dayRules.map((rule) => `${minutesToLabel(rule.startMinute)}–${minutesToLabel(rule.endMinute)}`).join(", ")}
                      </span>
                    );
                  })}
                </div>
              </div>
            ))
          )}

          {editingProfile ? (
            <ProfileEditor
              profile={editingProfile}
              baseZone={zone}
              saving={savingProfile}
              onChange={setEditingProfile}
              onCancel={() => setEditingProfile(null)}
              onSave={() => void saveProfile(editingProfile)}
            />
          ) : null}
        </CardContent>
      </Card>

      {/* Time off */}
      <Card>
        <CardHeader>
          <CardTitle>Time off & holidays</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto_auto]">
            <Input
              type="date"
              value={offDate}
              onChange={(event) => setOffDate(event.target.value)}
              aria-label="Date"
            />
            <Select value={offKind} onValueChange={setOffKind}>
              <SelectTrigger className="w-36" aria-label="Kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="time-off">Time off</SelectItem>
                <SelectItem value="holiday">Holiday</SelectItem>
              </SelectContent>
            </Select>
            <Input
              value={offTitle}
              onChange={(event) => setOffTitle(event.target.value)}
              placeholder="Label (optional)"
              aria-label="Label"
              className="w-44"
            />
            <Button size="sm" variant="outline" disabled={!offDate || savingOff} onClick={() => void saveTimeOff()}>
              {savingOff ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
              Add
            </Button>
          </div>
          {exceptions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No time off — bookable times follow your availability rules.</p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {exceptions.map((exception) => (
                <li key={exception.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{exception.title || exception.kind}</p>
                    <p className="text-xs text-subtle-foreground">
                      {formatInZone(new Date(exception.startUtc), zone, { dateStyle: "medium" })} ·{" "}
                      {formatInZone(new Date(exception.endUtc), zone, { dateStyle: "medium" })}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Remove"
                    onClick={() =>
                      void deleteExceptionAction(exception.id).then((result) => {
                        if (result.ok) toast({ title: "Removed", variant: "success" });
                      })
                    }
                  >
                    <X aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Meeting types */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle>Meeting types</CardTitle>
          <Button variant="outline" size="sm" onClick={() => setEditingType(newType())}>
            <Plus aria-hidden="true" />
            New type
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {meetingTypes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No meeting types yet — add one (for example “Quick Call”) to open your booking page.
            </p>
          ) : (
            <ul className="divide-y overflow-hidden rounded-xl border">
              {meetingTypes.map((type) => (
                <li key={type.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                      {type.name}
                      {!type.isActive ? <span className="text-xs text-subtle-foreground">(hidden)</span> : null}
                    </p>
                    <p className="truncate text-xs text-subtle-foreground">
                      /{type.slug} · {type.durationMinutes} min{type.location ? ` · ${type.location}` : ""}
                      {type.availabilityProfileId
                        ? ` · ${profiles.find((profile) => profile.id === type.availabilityProfileId)?.name ?? "custom availability"}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button variant="ghost" size="xs" onClick={() => setEditingType(type)}>
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete ${type.name}`}
                      onClick={() =>
                        void deleteMeetingTypeAction(type.id).then((result) => {
                          if (result.ok) toast({ title: "Meeting type deleted", variant: "success" });
                          else toast({ title: "Could not delete", description: result.message, variant: "info" });
                        })
                      }
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {editingType ? (
            <TypeEditor
              type={editingType}
              profiles={profiles}
              saving={savingType}
              questionDraft={questionDraft}
              onQuestionDraftChange={setQuestionDraft}
              onChange={setEditingType}
              onCancel={() => setEditingType(null)}
              onSave={() => void saveType(editingType)}
            />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

/* ─── Profile editor ─────────────────────────────────────────────────────── */

function ProfileEditor({
  profile,
  baseZone,
  saving,
  onChange,
  onCancel,
  onSave,
}: {
  profile: ProfileView;
  baseZone: string;
  saving: boolean;
  onChange: (profile: ProfileView) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const dayRules = (weekday: number) => profile.rules.filter((rule) => rule.weekday === weekday);

  function setDayRules(weekday: number, rules: { weekday: number; startMinute: number; endMinute: number }[]) {
    const others = profile.rules.filter((rule) => rule.weekday !== weekday);
    onChange({ ...profile, rules: [...others, ...rules] });
  }

  const valid = profile.name.trim().length > 0;

  return (
    <div className="rounded-xl border-2 border-brand-200 bg-brand-50/20 p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Profile name" htmlFor="profile-name" required>
          <Input
            id="profile-name"
            value={profile.name}
            onChange={(event) => onChange({ ...profile, name: event.target.value })}
            placeholder="Client Calls"
          />
        </Field>
        <Field label="Time zone" htmlFor="profile-zone" description={`Defaults to your booking zone (${baseZone.replace(/_/g, " ")}).`}>
          <Select
            value={profile.timeZone ?? baseZone}
            onValueChange={(value) => onChange({ ...profile, timeZone: value === baseZone ? null : value })}
          >
            <SelectTrigger id="profile-zone">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-56">
              {[baseZone, ...listTimeZones().filter((zone) => zone !== baseZone)].map((zone) => (
                <SelectItem key={zone} value={zone}>
                  {zone.replace(/_/g, " ")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <div className="mt-4 space-y-1.5">
        {WEEKDAYS.map((label, weekday) => {
          const rules = dayRules(weekday);
          return (
            <div key={label} className="flex items-center gap-3">
              <label className="flex w-24 shrink-0 items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={rules.length > 0}
                  onChange={(event) => setDayRules(weekday, event.target.checked ? [{ weekday, startMinute: 9 * 60, endMinute: 17 * 60 }] : [])}
                  className="size-4 rounded border-border-strong accent-brand-600"
                  aria-label={`${label} available`}
                />
                {label.slice(0, 3)}
              </label>
              {rules.length === 0 ? (
                <span className="text-xs text-subtle-foreground">Unavailable</span>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {rules.map((rule, index) => (
                    <span key={index} className="inline-flex items-center gap-1 rounded-lg border bg-background px-2 py-1 text-xs">
                      <input
                        type="time"
                        value={timeInputValue(rule.startMinute)}
                        onChange={(event) => {
                          const [hour, minute] = event.target.value.split(":").map(Number);
                          const next = [...rules];
                          next[index] = { ...rule, startMinute: hour! * 60 + minute! };
                          setDayRules(weekday, next);
                        }}
                        aria-label={`${label} start`}
                        className="bg-transparent tabular-nums focus-visible:outline-none"
                      />
                      <Clock className="size-3 text-subtle-foreground" aria-hidden="true" />
                      <input
                        type="time"
                        value={timeInputValue(rule.endMinute)}
                        onChange={(event) => {
                          const [hour, minute] = event.target.value.split(":").map(Number);
                          const next = [...rules];
                          next[index] = { ...rule, endMinute: hour! * 60 + minute! };
                          setDayRules(weekday, next);
                        }}
                        aria-label={`${label} end`}
                        className="bg-transparent tabular-nums focus-visible:outline-none"
                      />
                      {rules.length > 1 ? (
                        <button
                          type="button"
                          aria-label="Remove window"
                          onClick={() => setDayRules(weekday, rules.filter((_, i) => i !== index))}
                          className="text-subtle-foreground hover:text-foreground"
                        >
                          <X className="size-3" aria-hidden="true" />
                        </button>
                      ) : null}
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => setDayRules(weekday, [...rules, { weekday, startMinute: 18 * 60, endMinute: 21 * 60 }])}
                    className="text-xs font-medium text-brand-600 hover:underline"
                  >
                    + window
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Field label="Buffer before" htmlFor="profile-buffer-before" description="Minutes blocked before each booking.">
          <Input
            id="profile-buffer-before"
            type="number"
            min={0}
            max={120}
            value={profile.bufferBeforeMinutes}
            onChange={(event) => onChange({ ...profile, bufferBeforeMinutes: Number(event.target.value) || 0 })}
          />
        </Field>
        <Field label="Buffer after" htmlFor="profile-buffer-after">
          <Input
            id="profile-buffer-after"
            type="number"
            min={0}
            max={120}
            value={profile.bufferAfterMinutes}
            onChange={(event) => onChange({ ...profile, bufferAfterMinutes: Number(event.target.value) || 0 })}
          />
        </Field>
        <Field label="Minimum notice (hours)" htmlFor="profile-notice">
          <Input
            id="profile-notice"
            type="number"
            min={0}
            max={168}
            value={profile.minimumNoticeHours}
            onChange={(event) => onChange({ ...profile, minimumNoticeHours: Number(event.target.value) || 0 })}
          />
        </Field>
        <Field label="Book up to (days ahead)" htmlFor="profile-advance">
          <Input
            id="profile-advance"
            type="number"
            min={1}
            max={120}
            value={profile.maximumAdvanceDays}
            onChange={(event) => onChange({ ...profile, maximumAdvanceDays: Number(event.target.value) || 30 })}
          />
        </Field>
        <Field label="Max bookings per day" htmlFor="profile-limit" optional description="Leave empty for no limit.">
          <Input
            id="profile-limit"
            type="number"
            min={1}
            max={30}
            value={profile.dailyBookingLimit ?? ""}
            onChange={(event) => onChange({ ...profile, dailyBookingLimit: event.target.value ? Number(event.target.value) : null })}
          />
        </Field>
        <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
          <span className="text-sm text-foreground">Default profile</span>
          <Switch
            checked={profile.isDefault}
            onCheckedChange={(checked) => onChange({ ...profile, isDefault: checked })}
            aria-label="Make default profile"
          />
        </div>
      </div>

      <div className="mt-5 flex justify-end gap-2 border-t pt-4">
        <Button variant="outline" size="sm" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button size="sm" disabled={saving || !valid} onClick={onSave}>
          {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          Save profile
        </Button>
      </div>
    </div>
  );
}

/* ─── Meeting type editor ────────────────────────────────────────────────── */

function TypeEditor({
  type,
  profiles,
  saving,
  questionDraft,
  onQuestionDraftChange,
  onChange,
  onCancel,
  onSave,
}: {
  type: MeetingTypeView;
  profiles: ProfileView[];
  saving: boolean;
  questionDraft: string;
  onQuestionDraftChange: (value: string) => void;
  onChange: (type: MeetingTypeView) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const valid = type.name.trim().length > 0 && /^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(type.slug) && type.durationMinutes >= 5;

  function addQuestion() {
    const label = questionDraft.trim();
    if (!label) return;
    onChange({
      ...type,
      questions: [
        ...type.questions,
        { id: `q${Date.now().toString(36)}`, label: label.slice(0, 160), required: false, kind: "text" },
      ],
    });
    onQuestionDraftChange("");
  }

  return (
    <div className="rounded-xl border-2 border-brand-200 bg-brand-50/20 p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="type-name" required>
          <Input
            id="type-name"
            value={type.name}
            onChange={(event) =>
              onChange({
                ...type,
                name: event.target.value,
                slug: type.slug || event.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
              })
            }
            placeholder="Quick Call"
          />
        </Field>
        <Field label="Link slug" htmlFor="type-slug" required description="Used on your booking page.">
          {/* Raw input: Field binds the label to this element by id, so the "/" prefix is part of the placeholder. */}
          <input
            value={type.slug}
            onChange={(event) => onChange({ ...type, slug: event.target.value.toLowerCase() })}
            placeholder="your-link e.g. quick-call"
            maxLength={60}
            className={cn(inputControlClass, "h-9 px-3")}
          />
        </Field>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Field label="Duration (minutes)" htmlFor="type-duration" required>
          <Input
            id="type-duration"
            type="number"
            min={5}
            max={480}
            value={type.durationMinutes}
            onChange={(event) => onChange({ ...type, durationMinutes: Number(event.target.value) || 30 })}
          />
        </Field>
        <Field label="Location" htmlFor="type-location">
          <Input
            id="type-location"
            value={type.location}
            onChange={(event) => onChange({ ...type, location: event.target.value })}
            placeholder="Video call / office"
          />
        </Field>
        <Field label="Availability" htmlFor="type-availability">
          <Select
            value={type.availabilityProfileId ?? "default"}
            onValueChange={(value) => onChange({ ...type, availabilityProfileId: value === "default" ? null : value })}
          >
            <SelectTrigger id="type-availability">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Booking page default</SelectItem>
              {profiles.map((profile) => (
                <SelectItem key={profile.id} value={profile.id}>
                  {profile.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <Field label="Description" htmlFor="type-description" className="mt-4">
        <textarea
          id="type-description"
          value={type.description}
          onChange={(event) => onChange({ ...type, description: event.target.value })}
          rows={2}
          maxLength={600}
          className="field-input min-h-16 w-full rounded-lg border border-border-strong bg-background px-3 py-2 text-sm text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
          placeholder="What guests should expect."
        />
      </Field>

      <div className="mt-4 rounded-xl border bg-background p-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-subtle-foreground">Booking questions</p>
        <div className="mt-2 flex gap-2">
          <Input
            value={questionDraft}
            onChange={(event) => onQuestionDraftChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addQuestion();
              }
            }}
            placeholder="What should we focus on?"
          />
          <Button type="button" variant="outline" size="sm" onClick={addQuestion}>
            Add
          </Button>
        </div>
        {type.questions.length > 0 ? (
          <ul className="mt-3 space-y-1.5">
            {type.questions.map((question, index) => (
              <li key={question.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate text-foreground">{question.label}</span>
                <button
                  type="button"
                  aria-label={question.required ? "Required — click to make optional" : "Optional — click to require"}
                  onClick={() =>
                    onChange({
                      ...type,
                      questions: type.questions.map((item, i) => (i === index ? { ...item, required: !item.required } : item)),
                    })
                  }
                  className={cn(
                    "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                    question.required ? "border-brand-300 bg-brand-50 text-brand-700" : "border-border text-subtle-foreground",
                  )}
                >
                  {question.required ? "Required" : "Optional"}
                </button>
                <button
                  type="button"
                  aria-label="Remove question"
                  onClick={() => onChange({ ...type, questions: type.questions.filter((_, i) => i !== index) })}
                  className="shrink-0 text-subtle-foreground hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Cancel notice (minutes)" htmlFor="type-cancel-notice">
          <Input
            id="type-cancel-notice"
            type="number"
            min={0}
            max={10080}
            value={type.cancelNoticeMinutes}
            onChange={(event) => onChange({ ...type, cancelNoticeMinutes: Number(event.target.value) || 0 })}
          />
        </Field>
        <Field label="Reschedule notice (minutes)" htmlFor="type-resched-notice">
          <Input
            id="type-resched-notice"
            type="number"
            min={0}
            max={10080}
            value={type.rescheduleNoticeMinutes}
            onChange={(event) => onChange({ ...type, rescheduleNoticeMinutes: Number(event.target.value) || 0 })}
          />
        </Field>
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
        <span className="text-sm text-foreground">Visible on the booking page</span>
        <Switch
          checked={type.isActive}
          onCheckedChange={(checked) => onChange({ ...type, isActive: checked })}
          aria-label="Visible on booking page"
        />
      </div>

      <div className="mt-5 flex justify-end gap-2 border-t pt-4">
        <Button variant="outline" size="sm" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button size="sm" disabled={saving || !valid} onClick={onSave}>
          {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <CalendarClock aria-hidden="true" />}
          Save meeting type
        </Button>
      </div>
    </div>
  );
}
