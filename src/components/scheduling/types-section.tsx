"use client";

import * as React from "react";
import { Archive, ArchiveRestore, Code2, Copy, ExternalLink, Link2, Mail, MoreHorizontal, Pause, Play, Plus, Sparkles, Trash2, X } from "lucide-react";
import { duplicateLinkAction, setLinkStateAction, suggestQuestionsAction } from "@/app/(app)/calendar/scheduling/actions";
import { deleteMeetingTypeAction, saveMeetingTypeAction } from "@/app/(app)/settings/scheduling/actions";
import { PlainSelect } from "@/components/calendar/event-editor";
import { durationText } from "@/components/calendar/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Drawer, DrawerBody, DrawerCloseButton, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { dayKeyInZone, dayKeyMinuteToUtc, shiftDayKey } from "@/lib/calendar/tz";
import { VIDEO_PROVIDER_LABELS, type VideoProvider } from "@/lib/calendar/model";
import { SectionHeader } from "./section-header";
import type { MeetingTypeView, SchedulingData } from "./types";
import { useSave } from "./use-save";

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

const NEVER = { value: "never", label: "Not themselves" };
const NOTICE = [0, 60, 120, 240, 720, 1440, 2880, 10080];
const noticeOptions = (current: number) =>
  [...new Set([...NOTICE, current])]
    .sort((a, b) => a - b)
    .map((value) => ({ value: String(value), label: value === 0 ? "Until it starts" : value >= 1440 && value % 1440 === 0 ? `${value / 1440} ${value === 1440 ? "day" : "days"} before` : `${durationText(value)} before` }));

const FRESH: Omit<MeetingTypeView, "id" | "sortOrder"> = {
  name: "",
  slug: "",
  description: "",
  durationMinutes: 30,
  location: "",
  videoProvider: "none",
  colorToken: "brand",
  availabilityProfileId: null,
  questions: [],
  confirmationMessage: "",
  cancelNoticeMinutes: 60,
  rescheduleNoticeMinutes: 120,
  isActive: true,
  status: "live",
  visibility: "public",
  accessCode: "",
  requiresApproval: false,
  expiresAt: null,
  bufferBeforeMinutes: null,
  bufferAfterMinutes: null,
  minimumNoticeHours: null,
  maximumAdvanceDays: null,
  dailyBookingLimit: null,
  weeklyBookingLimit: null,
  guestReminders: [1440],
  followUpMessage: "",
  waitingRoom: true,
  guestCanReschedule: true,
  guestCanCancel: true,
  organizationId: null,
};

/** What hosts ask most often. Each stays editable once added. */
const COMMON: { label: string; kind: "text" | "paragraph" }[] = [
  { label: "Company", kind: "text" },
  { label: "Job title", kind: "text" },
  { label: "Phone number", kind: "text" },
  { label: "What is the meeting about?", kind: "paragraph" },
  { label: "Anything else we should know?", kind: "paragraph" },
];

const VISIBILITY = [
  { value: "public", label: "On my booking page" },
  { value: "unlisted", label: "Only with the link" },
  { value: "restricted", label: "Only with an access code" },
];
const REMINDERS = [10080, 2880, 1440, 120, 60, 15];
const reminderLabel = (minutes: number) => (minutes >= 1440 && minutes % 1440 === 0 ? `${minutes / 1440} ${minutes === 1440 ? "day" : "days"}` : durationText(minutes));

/** What the server accepts: everything but facts it works out itself. */
function inputOf({ id: _id, status: _status, ...input }: MeetingTypeView) {
  return { ...input, questions: input.questions.filter((question) => question.label.trim()) };
}

const embedCode = (link: string, name: string) =>
  `<iframe src="${link}?embed=1" title="${name.replace(/[&"<>]/g, (sign) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[sign]!)}" style="width:100%;height:720px;border:0" loading="lazy"></iframe>`;

export function TypesSection({ data }: { data: SchedulingData }) {
  const { origin, bookingPage } = data;
  const [editing, setEditing] = React.useState<MeetingTypeView | null>(null);
  const [showArchived, setShowArchived] = React.useState(false);
  const { save, saving } = useSave();
  const { toast } = useToast();
  const linkOf = (type: MeetingTypeView) => `${origin}/book/${bookingPage.bookingSlug}/${type.slug}`;
  const current = data.types.filter((type) => type.status !== "archived");
  const archived = data.types.filter((type) => type.status === "archived");

  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: done, variant: "success" });
    } catch {
      toast({ title: "Copy this", description: text });
    }
  }
  const setState = (type: MeetingTypeView, state: "live" | "paused" | "archived", done: string) => void save(() => setLinkStateAction(type.id, state), done);

  const row = (type: MeetingTypeView) => (
    <li key={type.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
      <div className="min-w-0 flex-1 basis-56">
        <p className="flex items-center gap-2 text-body font-semibold">
          <span className="truncate">{type.name}</span>
          {type.status === "paused" ? <Badge>Paused</Badge> : null}
          {type.status === "expired" ? <Badge variant="warning">Expired</Badge> : null}
          {type.organizationId ? <Badge variant="outline">{data.organizations.find((item) => item.id === type.organizationId)?.name ?? "Organization"}</Badge> : null}
          {type.visibility !== "public" && type.status !== "archived" ? <Badge variant="outline">{type.visibility === "restricted" ? "Access code" : "Unlisted"}</Badge> : null}
        </p>
        <p className="truncate text-body text-muted-foreground">
          {[
            durationText(type.durationMinutes),
            type.videoProvider !== "none" ? VIDEO_PROVIDER_LABELS[type.videoProvider as VideoProvider] : null,
            type.location || null,
            type.requiresApproval ? "you approve each booking" : null,
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
        <p className="truncate text-caption text-subtle-foreground">/{bookingPage.bookingSlug}/{type.slug}</p>
      </div>
      <div className="flex gap-2">
        {type.status === "live" ? (
          <Button variant="outline" size="sm" aria-label={`Copy the link to ${type.name}`} onClick={() => void copy(linkOf(type), "Link copied")}>
            <Link2 aria-hidden="true" /> Copy link
          </Button>
        ) : null}
        {type.status === "paused" ? (
          <Button variant="outline" size="sm" disabled={saving} aria-label={`Resume ${type.name}`} onClick={() => setState(type, "live", "People can book this again")}>
            <Play aria-hidden="true" /> Resume
          </Button>
        ) : null}
        {type.status !== "archived" ? (
          <Button variant="outline" size="sm" aria-label={`Edit ${type.name}`} onClick={() => setEditing(type)}>
            Edit
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" disabled={saving} aria-label={`More for ${type.name}`}>
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {type.status === "live" ? (
              <>
                <DropdownMenuItem asChild>
                  <a href={linkOf(type)} target="_blank" rel="noreferrer">
                    <ExternalLink aria-hidden="true" /> Preview
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={`mailto:?subject=${encodeURIComponent(type.name)}&body=${encodeURIComponent(`Choose a time that suits you:\n${linkOf(type)}`)}`}>
                    <Mail aria-hidden="true" /> Share by email
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void copy(embedCode(linkOf(type), type.name), "Embed code copied")}>
                  <Code2 aria-hidden="true" /> Copy embed code
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setState(type, "paused", "Paused. Existing bookings stay.")}>
                  <Pause aria-hidden="true" /> Pause
                </DropdownMenuItem>
              </>
            ) : null}
            <DropdownMenuItem onSelect={() => void save(() => duplicateLinkAction(type.id), "Copied. The copy is paused.")}>
              <Copy aria-hidden="true" /> Duplicate
            </DropdownMenuItem>
            {type.status === "archived" ? (
              <DropdownMenuItem onSelect={() => setState(type, "paused", "Restored. It is paused.")}>
                <ArchiveRestore aria-hidden="true" /> Restore
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => setState(type, "archived", "Archived. Existing bookings stay.")}>
                <Archive aria-hidden="true" /> Archive
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );

  return (
    <section aria-labelledby="types-title">
      <SectionHeader
        id="types-title"
        title="Booking links"
        description="One link for each kind of meeting people can book."
        action={
          <Button size="sm" onClick={() => setEditing({ id: "", sortOrder: Math.min(999, data.types.length), ...FRESH, videoProvider: data.video.some((option) => option.value === "meetingos") ? "meetingos" : "none" })}>
            <Plus aria-hidden="true" /> New link
          </Button>
        }
      />
      {current.length === 0 ? (
        <div className="border-y py-6">
          <p className="text-body">You have no booking links.</p>
          <p className="text-body text-muted-foreground">Add one, such as a 30 minute introduction, to start taking bookings.</p>
        </div>
      ) : (
        <ul className="divide-y border-y">{current.map(row)}</ul>
      )}
      {archived.length ? (
        <div className="mt-4">
          <Button variant="ghost" size="sm" className="-ml-2" aria-expanded={showArchived} onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? "Hide archived" : `Show archived (${archived.length})`}
          </Button>
          {showArchived ? <ul className="mt-2 divide-y border-y">{archived.map(row)}</ul> : null}
        </div>
      ) : null}
      {editing ? <TypeEditor key={editing.id} initial={editing} data={data} onClose={() => setEditing(null)} /> : null}
    </section>
  );
}

/** A number that may be left empty, which means "as in my hours" or "no limit". */
const optionalNumber = (value: string) => (value.trim() === "" ? null : Math.round(Number(value)));

function TypeEditor({ initial, data, onClose }: { initial: MeetingTypeView; data: SchedulingData; onClose: () => void }) {
  const id = React.useId();
  const [form, setForm] = React.useState(initial);
  const [slugTouched, setSlugTouched] = React.useState(Boolean(initial.id));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [removing, setRemoving] = React.useState(false);
  const [suggesting, setSuggesting] = React.useState(false);
  const { save, saving } = useSave();
  const { toast } = useToast();
  const zone = data.preferences.timeZone;
  const set = (patch: Partial<MeetingTypeView>) => setForm((current) => ({ ...current, ...patch }));
  const setQuestion = (index: number, patch: Partial<MeetingTypeView["questions"][number]>) =>
    set({ questions: form.questions.map((question, at) => (at === index ? { ...question, ...patch } : question)) });
  const addQuestion = (question: { label: string; kind: "text" | "paragraph" }) =>
    set({ questions: [...form.questions, { id: `q${crypto.randomUUID().slice(0, 8)}`, required: false, ...question }] });
  const common = COMMON.filter((item) => !form.questions.some((question) => question.label === item.label));
  const owners = data.organizations.filter((item) => item.mayPublish || item.id === initial.organizationId);
  const organization = data.organizations.find((item) => item.id === form.organizationId);
  const forced = Boolean(organization?.policy.requireWaitingRoom);
  const known = data.video.some((option) => option.value === form.videoProvider);
  const video = known ? data.video : [...data.video, { value: form.videoProvider, label: `${VIDEO_PROVIDER_LABELS[form.videoProvider as VideoProvider] ?? form.videoProvider} (not set up)` }];

  async function submit() {
    const found: Record<string, string> = {};
    if (!form.name.trim()) found.name = "Give this meeting a name.";
    if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(form.slug)) found.slug = "Use at least 2 lowercase letters, numbers or hyphens.";
    if (!(form.durationMinutes >= 5 && form.durationMinutes <= 480)) found.duration = "Between 5 and 480 minutes.";
    if (form.visibility === "restricted" && form.accessCode.trim().length < 6) found.code = "Use at least 6 characters.";
    const ranges: [string, number | null, number, number][] = [
      ["before", form.bufferBeforeMinutes, 0, 120],
      ["after", form.bufferAfterMinutes, 0, 120],
      ["notice", form.minimumNoticeHours, 0, 168],
      ["advance", form.maximumAdvanceDays, 1, 120],
      ["daily", form.dailyBookingLimit, 1, 30],
      ["weekly", form.weeklyBookingLimit, 1, 100],
    ];
    for (const [name, value, min, max] of ranges) if (value !== null && !(value >= min && value <= max)) found[name] = `Between ${min} and ${max}.`;
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) return document.getElementById(`${id}-${first}`)?.focus();
    if (await save(() => saveMeetingTypeAction(form.id || null, inputOf(form)), "Booking link saved")) onClose();
  }

  async function suggest() {
    setSuggesting(true);
    const result = await suggestQuestionsAction({ name: form.name, description: form.description, existing: form.questions.map((question) => question.label) }).catch(() => null);
    setSuggesting(false);
    if (!result?.ok) return toast({ title: "No suggestions right now", description: result?.message, variant: "danger" });
    if (result.questions.length === 0) return toast({ title: "Nothing to add to your questions" });
    setForm((now) => ({
      ...now,
      questions: [...now.questions, ...result.questions.map((label) => ({ id: `q${crypto.randomUUID().slice(0, 8)}`, label, required: false, kind: "paragraph" as const }))].slice(0, 10),
    }));
    toast({ title: "Suggestions added", description: "Edit or remove them. Nothing is saved yet." });
  }

  return (
    <Drawer open onOpenChange={(open) => (open || saving ? undefined : onClose())} className="sm:max-w-xl">
        <DrawerHeader className="flex-row items-center justify-between">
          <DrawerTitle>{initial.id ? "Edit booking link" : "New booking link"}</DrawerTitle>
          <DrawerCloseButton />
        </DrawerHeader>
        <DrawerBody className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
            <Field label="Name" htmlFor={`${id}-name`} error={errors.name} required>
              <Input value={form.name} maxLength={120} placeholder="Introduction" onChange={(event) => set({ name: event.target.value, ...(slugTouched ? {} : { slug: slugOf(event.target.value) }) })} />
            </Field>
            <Field label="Minutes" htmlFor={`${id}-duration`} error={errors.duration} required>
              <Input type="number" min={5} max={480} step={5} value={form.durationMinutes || ""} onChange={(event) => set({ durationMinutes: Number(event.target.value) })} />
            </Field>
          </div>
          <Field label="Description" htmlFor={`${id}-description`} description="Shown to guests before they choose a time." optional>
            <Textarea value={form.description} maxLength={600} onChange={(event) => set({ description: event.target.value })} />
          </Field>
          <Field label="Address" htmlFor={`${id}-slug`} error={errors.slug} description={`${data.origin}/book/${data.bookingPage.bookingSlug}/${form.slug || "…"}`} required>
            <Input value={form.slug} maxLength={60} onChange={(event) => { setSlugTouched(true); set({ slug: event.target.value.toLowerCase() }); }} />
          </Field>
          {owners.length ? (
            <Field label="Belongs to" htmlFor={`${id}-owner`} description={form.organizationId ? "You are the host. Bookings and meetings belong to the organization, and its booking rules apply." : undefined}>
              <PlainSelect
                value={form.organizationId ?? "me"}
                options={[{ value: "me", label: "Me" }, ...owners.map((item) => ({ value: item.id, label: item.name }))]}
                onChange={(value) => set({ organizationId: value === "me" ? null : value })}
              />
            </Field>
          ) : null}
          <div className="grid gap-4 border-t pt-5 sm:grid-cols-2">
            <Field label="Location" htmlFor={`${id}-location`} optional>
              <Input value={form.location} maxLength={300} placeholder="Address or phone" onChange={(event) => set({ location: event.target.value })} />
            </Field>
            <Field label="Video" htmlFor={`${id}-video`} description={known ? (data.zoom.status === "connected" ? undefined : "Connect Zoom under Connections to offer it here.") : "Guests won't get a join link until this is set up."}>
              <PlainSelect value={form.videoProvider} options={video} onChange={(videoProvider) => set({ videoProvider })} />
            </Field>
            {form.videoProvider === "meetingos" ? (
              <label className="flex items-center justify-between gap-4 text-body sm:col-span-2">
                <span>
                  Waiting room
                  <span className="block text-caption text-muted-foreground">
                    {forced ? `${organization!.name} asks for this.` : form.waitingRoom ? "You let each guest in." : "Anyone with the meeting link joins straight away, also before you."}
                  </span>
                </span>
                <Switch checked={forced || form.waitingRoom} disabled={forced} onCheckedChange={(waitingRoom) => set({ waitingRoom })} />
              </label>
            ) : null}
            <Field label="Hours" htmlFor={`${id}-hours`} className="sm:col-span-2">
              <PlainSelect
                value={form.availabilityProfileId ?? "default"}
                options={[{ value: "default", label: "My default hours" }, ...data.hours.map((item) => ({ value: item.id, label: item.name }))]}
                onChange={(value) => set({ availabilityProfileId: value === "default" ? null : value })}
              />
            </Field>
          </div>

          <fieldset className="border-t pt-5">
            <legend className="float-left text-sm font-medium">Questions for guests</legend>
            <p className="clear-both text-caption text-muted-foreground">Name and email are always asked.</p>
            <ul className="clear-both space-y-3 pt-2">
              {form.questions.map((question, index) => (
                <li key={question.id} className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1 basis-52">
                    <Input aria-label={`Question ${index + 1}`} value={question.label} maxLength={160} placeholder="What should we talk about?" onChange={(event) => setQuestion(index, { label: event.target.value })} />
                  </div>
                  <div className="w-32">
                    <PlainSelect
                      aria-label={`Answer length for question ${index + 1}`}
                      value={question.kind}
                      options={[
                        { value: "text", label: "Short" },
                        { value: "paragraph", label: "Long" },
                      ]}
                      onChange={(kind) => setQuestion(index, { kind })}
                    />
                  </div>
                  <label className="flex items-center gap-2 text-caption">
                    <Switch checked={question.required} onCheckedChange={(required) => setQuestion(index, { required })} /> Required
                  </label>
                  <Button variant="ghost" size="icon-xs" aria-label={`Remove question ${index + 1}`} onClick={() => set({ questions: form.questions.filter((_, at) => at !== index) })}>
                    <X aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
            {form.questions.length < 10 ? (
              <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => addQuestion({ label: "", kind: "text" })}>
                <Plus aria-hidden="true" /> Add a question
              </Button>
              {common.length ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="sm">Common questions</Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {common.map((item) => (
                      <DropdownMenuItem key={item.label} onSelect={() => addQuestion(item)}>
                        {item.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
              <Button variant="ghost" size="sm" loading={suggesting} disabled={!form.name.trim()} onClick={() => void suggest()}>
                <Sparkles aria-hidden="true" /> Suggest questions
              </Button>
              </div>
            ) : null}
          </fieldset>

          <fieldset className="border-t pt-5">
            <legend className="float-left text-sm font-medium">Who can book</legend>
            <div className="clear-both grid gap-4 pt-2 sm:grid-cols-2">
              <Field label="Visible" htmlFor={`${id}-visibility`}>
                <PlainSelect value={form.visibility} options={VISIBILITY} onChange={(visibility) => set({ visibility })} />
              </Field>
              {form.visibility === "restricted" ? (
                <Field label="Access code" htmlFor={`${id}-code`} error={errors.code} description="Give it only to people who may book." required>
                  <Input value={form.accessCode} maxLength={40} autoComplete="off" onChange={(event) => set({ accessCode: event.target.value })} />
                </Field>
              ) : null}
              <Field label="Stops working after" htmlFor={`${id}-expires`} optional>
                <Input
                  type="date"
                  value={form.expiresAt ? shiftDayKey(dayKeyInZone(new Date(form.expiresAt), zone), -1) : ""}
                  onChange={(event) => set({ expiresAt: event.target.value ? dayKeyMinuteToUtc(shiftDayKey(event.target.value, 1), 0, zone).toISOString() : null })}
                />
              </Field>
            </div>
            <label className="mt-4 flex items-center justify-between gap-4 text-body">
              <span>
                Ask me before confirming
                <span className="block text-caption text-muted-foreground">The time is held while you decide.</span>
              </span>
              <Switch checked={form.requiresApproval} onCheckedChange={(requiresApproval) => set({ requiresApproval })} />
            </label>
          </fieldset>

          <fieldset className="border-t pt-5">
            <legend className="float-left text-sm font-medium">Limits</legend>
            <p className="clear-both text-caption text-muted-foreground">Empty fields follow the hours you chose above.</p>
            <div className="grid gap-4 pt-3 sm:grid-cols-2">
              {(
                [
                  ["before", "Free time before, minutes", "bufferBeforeMinutes"],
                  ["after", "Free time after, minutes", "bufferAfterMinutes"],
                  ["notice", "Shortest notice, hours", "minimumNoticeHours"],
                  ["advance", "How far ahead, days", "maximumAdvanceDays"],
                  ["daily", "Most per day", "dailyBookingLimit"],
                  ["weekly", "Most per week", "weeklyBookingLimit"],
                ] as const
              ).map(([name, label, key]) => (
                <Field key={name} label={label} htmlFor={`${id}-${name}`} error={errors[name]}>
                  <Input type="number" min={0} value={form[key] ?? ""} placeholder={key.endsWith("Limit") ? "No limit" : "As in my hours"} onChange={(event) => set({ [key]: optionalNumber(event.target.value) })} />
                </Field>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-4 border-t pt-5 sm:grid-cols-2">
            <Field label="Guests can reschedule" htmlFor={`${id}-reschedule`}>
              <PlainSelect
                value={form.guestCanReschedule ? String(form.rescheduleNoticeMinutes) : "never"}
                options={[...noticeOptions(form.rescheduleNoticeMinutes), NEVER]}
                onChange={(value) => set(value === "never" ? { guestCanReschedule: false } : { guestCanReschedule: true, rescheduleNoticeMinutes: Number(value) })}
              />
            </Field>
            <Field label="Guests can cancel" htmlFor={`${id}-cancel`}>
              <PlainSelect
                value={form.guestCanCancel ? String(form.cancelNoticeMinutes) : "never"}
                options={[...noticeOptions(form.cancelNoticeMinutes), NEVER]}
                onChange={(value) => set(value === "never" ? { guestCanCancel: false } : { guestCanCancel: true, cancelNoticeMinutes: Number(value) })}
              />
            </Field>
          </div>
          <Field label="Message after booking" htmlFor={`${id}-message`} description="Shown on the confirmation and in the email." optional>
            <Textarea value={form.confirmationMessage} maxLength={600} onChange={(event) => set({ confirmationMessage: event.target.value })} />
          </Field>
          <fieldset className="border-t pt-5">
            <legend className="float-left text-sm font-medium">Email reminders to the guest</legend>
            <div className="clear-both flex flex-wrap gap-2 pt-2">
              {[...new Set([...REMINDERS, ...form.guestReminders])].sort((a, b) => b - a).map((minutes) => {
                const on = form.guestReminders.includes(minutes);
                return (
                  <Button
                    key={minutes}
                    size="sm"
                    variant={on ? "secondary" : "outline"}
                    aria-pressed={on}
                    disabled={!on && form.guestReminders.length >= 4}
                    onClick={() => set({ guestReminders: on ? form.guestReminders.filter((item) => item !== minutes) : [...form.guestReminders, minutes] })}
                  >
                    {reminderLabel(minutes)} before
                  </Button>
                );
              })}
            </div>
          </fieldset>
          <Field label="Thank-you message" htmlFor={`${id}-followup`} description="Emailed an hour after the meeting. Leave it empty to send nothing." optional>
            <Textarea value={form.followUpMessage} maxLength={1000} onChange={(event) => set({ followUpMessage: event.target.value })} />
          </Field>
        </DrawerBody>
        <DrawerFooter>
          {initial.id ? (
            <Button variant="ghost" className="mr-auto" disabled={saving} onClick={() => setRemoving(true)}>
              <Trash2 aria-hidden="true" /> Delete
            </Button>
          ) : null}
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={saving && !removing} onClick={() => void submit()}>
            Save link
          </Button>
        </DrawerFooter>
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title={`Delete “${initial.name}”?`}
          description="The link stops working. Pause or archive it instead if you may need it again."
          confirmLabel="Delete link"
          tone="danger"
          loading={saving}
          onConfirm={async () => {
            if (await save(() => deleteMeetingTypeAction(initial.id), "Booking link deleted")) onClose();
            else setRemoving(false);
          }}
        />
    </Drawer>
  );
}
