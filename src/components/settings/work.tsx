"use client";

import * as React from "react";
import Link from "next/link";
import { AiPreferenceSettings, type AiPreferenceValues } from "@/components/settings/ai-preferences";
import { saveSchedule } from "@/components/settings/client";
import { SettingsLink, SettingsPage, SettingsRow, SettingsSection, SettingsSelect, SettingsToggle, useServerValue } from "@/components/settings/ui";
import { DeviceSettings } from "@/components/meetings/meeting-devices";
import { MicCheck, usePreview, type PreviewState } from "@/components/meetings/media-check";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { chosenDevices, rememberDevice, type ChosenDevices } from "@/lib/live/devices";
import { usePreferences } from "@/lib/meetings/preferences";
import type { OrgPolicyView } from "@/lib/settings/model";
import type { ScheduleView } from "@/lib/server/settings/schedule";

const BY_ORG = "Decided by your organization.";

/* ─── Meetings ──────────────────────────────────────────────────────────── */

export function MeetingSettings({ rules, room }: { rules: OrgPolicyView; room: string | null }) {
  const [prefs, change] = usePreferences();
  return (
    <SettingsPage title="Meetings" description="How you join, what you see, and what is usual for meetings you make.">
      <SettingsSection id="joining" title="When you join" description="You can still change each of these before you go in.">
        <SettingsToggle id="join-mic" title="Microphone on" checked={prefs.mic} onChange={(mic) => change({ mic })} />
        <SettingsToggle id="join-camera" title="Camera on" checked={prefs.camera} onChange={(camera) => change({ camera })} />
        <SettingsSelect id="join-blur" title="Blur my background" description="Where the browser and camera can do it." value={prefs.blur === null ? "system" : prefs.blur ? "on" : "off"} onChange={(value) => change({ blur: value === "system" ? null : value === "on" })} options={[{ value: "system", label: "As set on my computer" }, { value: "on", label: "Always" }, { value: "off", label: "Never" }]} />
        <SettingsLink title="Camera, microphone and speaker" description="Choose and test them for this device." href="/settings/devices" />
      </SettingsSection>
      <SettingsSection id="room" title="In the meeting" description="Who may share a screen or write in the chat is up to the host of each meeting.">
        <SettingsSelect id="layout" title="Start with" value={prefs.view} onChange={(view) => change({ view })} options={[{ value: "gallery", label: "Gallery, everyone alike" }, { value: "speaker", label: "Speaker, whoever talks" }]} />
        <SettingsToggle id="self-view" title="Show my own picture" description="The others see you either way." checked={!prefs.hideSelf} onChange={(show) => change({ hideSelf: !show })} />
        <SettingsToggle id="room-captions" title="Captions" description="Shown while a host keeps a transcript." checked={prefs.captions} onChange={(captions) => change({ captions })} />
      </SettingsSection>
      <SettingsSection title="Meetings you make" description="The usual choice for new ones. Each meeting can differ.">
        <SettingsToggle id="waiting-room" title="Waiting room" description="People you didn't invite wait until you let them in." checked={rules.requireWaitingRoom || prefs.waitingRoom} locked={rules.requireWaitingRoom ? BY_ORG : null} onChange={(waitingRoom) => change({ waitingRoom })} />
        <SettingsToggle id="guests" title="Guests without an account" description="They can come in with the link." checked={rules.guestsInMeetings && prefs.guests} locked={rules.guestsInMeetings ? null : BY_ORG} onChange={(guests) => change({ guests })} />
        <SettingsLink id="own-room" title="Your meeting room" description="One link that always leads to you." href={room ?? "/meetings"} value={room ? undefined : "Not made yet"} />
      </SettingsSection>
      <SettingsSection id="recording" title="Recording and transcripts" description="Started by the host in the meeting, never by itself. Everybody in the room sees that it runs.">
        <SettingsRow title="Recording" wrap={false} description={rules.allowRecording ? "Hosts may record." : "Your organization has switched it off."}><Badge variant={rules.allowRecording ? "success" : undefined}>{rules.allowRecording ? "Allowed" : "Off"}</Badge></SettingsRow>
        <SettingsRow title="Transcripts" wrap={false} description={rules.allowTranscription ? "Hosts may keep one. Speech becomes text in each person's own browser." : "Your organization has switched them off."}><Badge variant={rules.allowTranscription ? "success" : undefined}>{rules.allowTranscription ? "Allowed" : "Off"}</Badge></SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}

/* ─── Camera and sound ──────────────────────────────────────────────────── */

const never = () => () => undefined;
export function DevicePage() {
  const here = React.useSyncExternalStore(never, () => true, () => false);
  return (
    <SettingsPage title="Camera and sound" description="For this device and browser only. Meetings and calls use what you choose here.">
      {here ? <Devices /> : <div className="h-96" aria-hidden="true" />}
    </SettingsPage>
  );
}
const PROBLEM: Partial<Record<PreviewState, string>> = {
  blocked: "Your browser blocks it. Allow it next to the address; the test then goes on by itself.",
  missing: "It couldn't be started. Another program may be using it, or none is plugged in.",
  stopped: "It stopped. It may have been unplugged.",
};
function Devices() {
  const [chosen, setChosen] = React.useState<ChosenDevices>(chosenDevices);
  const [testing, setTesting] = React.useState(false);
  const camera = usePreview("video", testing, chosen.videoinput);
  const mic = usePreview("audio", testing, chosen.audioinput);
  const video = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => {
    if (video.current) video.current.srcObject = camera.stream;
  }, [camera.stream]);
  const problems = testing ? [["Camera", camera.state], ["Microphone", mic.state]].flatMap(([what, state]) => PROBLEM[state as PreviewState] ? [`${what}: ${PROBLEM[state as PreviewState]}`] : []) : [];
  return (
    <>
      <SettingsSection id="devices" title="Camera, microphone and speaker" description="The button beside the speaker plays a sound through it.">
        <div className="max-w-lg py-4">
          <DeviceSettings chosen={chosen} onPick={(kind, deviceId) => setChosen(rememberDevice(kind, deviceId))} refreshKey={camera.stream || mic.stream ? "named" : "plain"} />
          <p className="mt-3 text-[13px] text-muted-foreground">Browsers show the names once you allowed access, for example by testing below.</p>
        </div>
      </SettingsSection>
      <SettingsSection id="test" title="Test them" description="Only you see and hear this. Nothing is recorded or sent.">
        <div className="max-w-lg space-y-4 py-4">
          {testing ? (
            <>
              <div className="aspect-video overflow-hidden rounded-2xl bg-[#13151a]">
                {camera.stream ? <video ref={video} autoPlay playsInline muted aria-label="Your camera" className="h-full w-full -scale-x-100 object-cover" /> : <p className="flex h-full items-center justify-center text-sm text-white/70">{camera.state === "starting" ? "Starting your camera…" : "No picture"}</p>}
              </div>
              {mic.stream ? <><p className="text-[13px] text-muted-foreground">Say something. The bar moves when your microphone hears you.</p><MicCheck key={mic.stream.id} stream={mic.stream} /></> : null}
              {problems.map((problem) => <p key={problem} role="alert" className="text-[13px] text-danger-700">{problem}</p>)}
            </>
          ) : null}
          <Button type="button" variant="outline" onClick={() => setTesting(!testing)}>{testing ? "Stop the test" : "Test camera and microphone"}</Button>
        </div>
      </SettingsSection>
    </>
  );
}

/* ─── Calendar and booking ──────────────────────────────────────────────── */

export interface CalendarFacts {
  hours: string;
  links: number;
  bookingPath: string;
  calendars: { id: string; name: string; account: string; ok: boolean }[];
}
const LENGTHS = [15, 20, 25, 30, 45, 50, 60, 90, 120];
const LEADS: [number, string][] = [[0, "When it starts"], [5, "5 minutes before"], [10, "10 minutes before"], [15, "15 minutes before"], [20, "20 minutes before"], [30, "30 minutes before"], [60, "1 hour before"], [1440, "1 day before"]];
const lead = (minutes: number) => LEADS.find(([value]) => value === minutes)?.[1] ?? (minutes % 1440 === 0 ? `${minutes / 1440} days before` : minutes % 60 === 0 ? `${minutes / 60} hours before` : `${minutes} minutes before`);

export function CalendarSettings({ schedule, facts }: { schedule: ScheduleView; facts: CalendarFacts }) {
  const [time, change] = useServerValue(schedule, saveSchedule);
  const free = LEADS.filter(([value]) => !time.defaultReminders.includes(value));
  return (
    <SettingsPage title="Calendar and booking" description="What is usual for new events, when you work, and how people book time with you.">
      <SettingsSection title="New events">
        <SettingsSelect id="duration" title="Default length" value={String(time.defaultDurationMinutes)} onChange={(value) => void change({ defaultDurationMinutes: Number(value) })} options={[...new Set([...LENGTHS, time.defaultDurationMinutes])].sort((a, b) => a - b).map((value) => ({ value: String(value), label: `${value} minutes` }))} />
        <SettingsRow id="reminders" title="Reminders" description="Up to five. An event can have others.">
          <div className="flex max-w-80 flex-wrap items-center gap-2 sm:justify-end">
            {[...time.defaultReminders].sort((a, b) => a - b).map((value) => <Button key={value} type="button" size="sm" variant="outline" aria-label={`Remove the reminder ${lead(value)}`} onClick={() => void change({ defaultReminders: time.defaultReminders.filter((item) => item !== value) })}>{lead(value)}<span aria-hidden="true">×</span></Button>)}
            {time.defaultReminders.length < 5 && free.length > 0 ? (
              <select aria-label="Add a reminder" value="" onChange={(event) => event.target.value && void change({ defaultReminders: [...time.defaultReminders, Number(event.target.value)] })} className="h-8 rounded-lg border bg-background px-2 text-[13px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 max-sm:h-11">
                <option value="">Add…</option>
                {free.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            ) : null}
          </div>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="Your time">
        <SettingsLink id="working-hours" title="Working hours" description="Also breaks, notice and how many bookings a day." href="/calendar/scheduling?tab=hours" value={facts.hours} />
        <SettingsToggle id="free-busy" title="Show colleagues when I'm busy" description="Members of your organizations see that you're busy, never with what." checked={time.shareFreeBusy} onChange={(shareFreeBusy) => void change({ shareFreeBusy })} />
        <SettingsLink title="Time zone" href="/settings/region#time-zone" value={time.timeZone.replaceAll("_", " ")} />
      </SettingsSection>
      <SettingsSection id="booking" title="Booking links">
        <SettingsLink title="Links and rules" description="Lengths, questions, notice, approval and who sees them." href="/calendar/scheduling?tab=links" value={facts.links === 0 ? "None yet" : `${facts.links} active`} />
        <SettingsLink title="Booking page" description="What people see when they book." href="/calendar/scheduling?tab=page" value={facts.bookingPath} />
      </SettingsSection>
      <SettingsSection id="calendars" title="Connected calendars" description={<>Connect or disconnect them under <Link href="/settings/integrations#calendar" className="font-medium text-brand-700 underline-offset-4 hover:underline">Integrations</Link>.</>}>
        {facts.calendars.length === 0 ? <p className="py-4 text-body text-muted-foreground">None. Your events live in MeetingOS.</p> : facts.calendars.map((item) => <SettingsRow key={item.id} title={item.name} description={item.account} wrap={false}><Badge variant={item.ok ? "success" : "warning"}>{item.ok ? "Connected" : "Needs attention"}</Badge></SettingsRow>)}
      </SettingsSection>
    </SettingsPage>
  );
}

/* ─── Intelligence ──────────────────────────────────────────────────────── */

export function IntelligenceSettings({ preferences, state, organization, usedToday, limit }: { preferences: AiPreferenceValues; state: "ready" | "not-configured" | "organization-off"; organization: string; usedToday: number; limit: number }) {
  return (
    <SettingsPage title="Intelligence" description="How the AI writes for you, and what it may use.">
      <SettingsSection title="Now">
        <SettingsRow id="ai-status" title="AI" wrap={false} description={{ ready: `${usedToday} of ${limit} requests used today.`, "not-configured": "No AI provider is set up on this server, so nothing is sent anywhere. What you choose below counts once there is one.", "organization-off": `${organization} has switched AI off for everybody who works in it. Your own choices below are kept.` }[state]}>
          <Badge variant={state === "ready" ? "success" : undefined}>{state === "ready" ? "Available" : state === "not-configured" ? "Not set up" : "Off"}</Badge>
        </SettingsRow>
      </SettingsSection>
      <AiPreferenceSettings initial={preferences} />
      <SettingsSection id="ai-data" title="What is sent to the AI">
        <div className="space-y-2 py-4 text-body leading-6 text-foreground">
          <p>Only when you ask for something, and only the parts needed to answer it. The AI sees nothing you couldn&apos;t open yourself.</p>
          <p>It suggests; it doesn&apos;t send, book or delete anything until you confirm.</p>
        </div>
        <SettingsLink title="What it has done for you" description="Every answer and suggestion, and the memory index." href="/memory" />
      </SettingsSection>
    </SettingsPage>
  );
}
