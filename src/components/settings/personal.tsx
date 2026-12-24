"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { HomeLayoutControls } from "@/components/home/home-customize";
import { saveSchedule } from "@/components/settings/client";
import { SettingsLink, SettingsPage, SettingsRow, SettingsSection, SettingsSegments, SettingsSelect, SettingsToggle, useServerValue } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Kbd } from "@/components/ui/kbd";
import { useDisplay } from "@/lib/theme";
import { usePreferences as useMeetingPreferences } from "@/lib/meetings/preferences";
import { usePreferences } from "@/lib/preferences";
import { START_PAGES, START_PAGE_LABEL } from "@/lib/settings/model";

export function AppearanceSettings() {
  const [display, change] = useDisplay();
  const { preferences, update } = usePreferences();
  return (
    <SettingsPage title="Appearance" description="These follow your account to every device you sign in on.">
      <SettingsSection title="Look">
        <SettingsSegments id="theme" title="Theme" description="System follows your computer." value={display.theme} onChange={(theme) => change({ theme })} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
      </SettingsSection>
      <SettingsSection title="Start">
        <SettingsSelect id="start-page" title="Start page" description="What opens after you sign in." value={preferences.startPage} onChange={(startPage) => update({ startPage })} options={START_PAGES.map((value) => ({ value, label: START_PAGE_LABEL[value] }))} />
      </SettingsSection>
      <SettingsSection id="home-layout" title="Home layout" description="What needs you, your next meeting and today's schedule always show.">
        <div className="space-y-5 py-3"><HomeLayoutControls /></div>
      </SettingsSection>
      <SettingsSection title="Reading">
        <SettingsLink title="Text size, contrast and motion" description="Under Accessibility." href="/settings/accessibility" />
      </SettingsSection>
    </SettingsPage>
  );
}

const offsetOf = (zone: string) => {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(new Date()).find((part) => part.type === "timeZoneName")?.value ?? "";
  } catch {
    return "";
  }
};
const zoneLabel = (zone: string) => `${zone.replaceAll("_", " ")} (${offsetOf(zone)})`;
let zones: { value: string; label: string }[] | null = null;
const allZones = () => (zones ??= ["UTC", ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "UTC")].map((zone) => ({ value: zone, label: zoneLabel(zone) })));

export function ZonePicker({ value, onChange, id, label }: { value: string; onChange: (zone: string) => void; id?: string; label: string }) {
  // Hundreds of labels: only once the page stands.
  const [options, setOptions] = React.useState([{ value, label: value.replaceAll("_", " ") }]);
  React.useEffect(() => {
    const timer = setTimeout(() => setOptions(allZones().some((zone) => zone.value === value) ? allZones() : [{ value, label: zoneLabel(value) }, ...allZones()]), 0);
    return () => clearTimeout(timer);
  }, [value]);
  return <Combobox id={id} aria-label={label} className="w-full max-sm:h-11 sm:w-72" value={value} onValueChange={(zone) => zone && onChange(zone)} options={options} searchPlaceholder="City or region" emptyText="No time zone fits." />;
}

export function RegionSettings({ timeZone, timeZoneSet }: { timeZone: string; timeZoneSet: boolean }) {
  const router = useRouter();
  const [zone, saveZone] = useServerValue({ timeZone }, saveSchedule);
  // The frame around every page holds the zone that times are shown in.
  const changeZone = async (change: { timeZone: string }) => { if (await saveZone(change)) router.refresh(); };
  const { preferences, update } = usePreferences();
  const here = React.useSyncExternalStore(() => () => undefined, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => null);
  return (
    <SettingsPage title="Language and time" description="How times and weeks are shown, and what language you read.">
      <SettingsSection title="Time">
        <SettingsRow id="time-zone" title="Time zone" description={<>Used for every time MeetingOS shows you, for reminders and for your booking page.{timeZoneSet ? "" : " Not chosen by you yet."}</>}>
          <ZonePicker label="Time zone" value={zone.timeZone} onChange={(timeZone) => void changeZone({ timeZone })} />
          {here && here !== zone.timeZone ? <Button type="button" size="sm" variant="outline" onClick={() => void changeZone({ timeZone: here })}>Use {here.split("/").pop()!.replaceAll("_", " ")}</Button> : null}
        </SettingsRow>
        <SettingsSegments id="time-format" title="Time format" value={preferences.timeFormat} onChange={(timeFormat) => update({ timeFormat })} options={[{ value: "12h", label: "3:30 PM" }, { value: "24h", label: "15:30" }]} />
        <SettingsSegments id="week-start" title="First day of the week" value={preferences.weekStart} onChange={(weekStart) => update({ weekStart })} options={[{ value: "monday", label: "Monday" }, { value: "sunday", label: "Sunday" }]} />
      </SettingsSection>
      <SettingsSection id="language" title="Language">
        <SettingsRow title="MeetingOS" description="The app is only available in English for now."><span className="text-body text-muted-foreground">English</span></SettingsRow>
        <SettingsLink title="Language the AI writes in" description="Summaries, briefings and answers can come in another language." href="/settings/intelligence#ai-language" />
      </SettingsSection>
    </SettingsPage>
  );
}

const KEYS: [string, string[]][] = [
  ["Search everything", ["Ctrl", "K"]],
  ["Search these settings", ["/"]],
  ["Go through a page", ["Tab"]],
  ["Close a window or a menu", ["Esc"]],
];
export function AccessibilitySettings() {
  const [display, change] = useDisplay();
  const [meeting, changeMeeting] = useMeetingPreferences();
  return (
    <SettingsPage title="Accessibility" description="These follow your account. What your computer or browser is set to counts as well.">
      <SettingsSection title="Seeing">
        <SettingsSegments id="text-size" title="Text size" description="Text and the space around it grow together. The zoom of your browser comes on top." value={display.textSize} onChange={(textSize) => change({ textSize })} options={[{ value: "normal", label: "Normal" }, { value: "large", label: "Large" }, { value: "larger", label: "Larger" }]} />
        <SettingsToggle id="contrast" title="More contrast" description="Darker secondary text and clearer lines." checked={display.contrast === "more"} onChange={(on) => change({ contrast: on ? "more" : "normal" })} />
        <SettingsToggle id="motion" title="Less motion" description="Panels and pages change without moving. If your computer asks for less motion, this happens anyway." checked={display.motion === "reduced"} onChange={(on) => change({ motion: on ? "reduced" : "system" })} />
      </SettingsSection>
      <SettingsSection title="Hearing">
        <SettingsToggle id="captions" title="Captions in meetings" description="Shown while a host keeps a transcript." checked={meeting.captions} onChange={(captions) => changeMeeting({ captions })} />
      </SettingsSection>
      <SettingsSection id="keyboard" title="Keyboard" description="Everything can be reached with the keyboard, and pages are labelled for screen readers.">
        <dl>{KEYS.map(([what, keys]) => <div key={what} className="flex items-center justify-between gap-4 border-b py-3 text-body last:border-b-0"><dt>{what}</dt><dd className="flex gap-1">{keys.map((key) => <Kbd key={key}>{key}</Kbd>)}</dd></div>)}</dl>
        <p className="py-3 text-[13px] text-muted-foreground">On a Mac, ⌘ takes the place of Ctrl. In Communicate, press Ctrl and / for its own list.</p>
      </SettingsSection>
    </SettingsPage>
  );
}
