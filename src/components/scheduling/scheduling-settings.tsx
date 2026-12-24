"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { adoptTimeZoneAction } from "@/app/(app)/calendar/actions";
import { SegmentedControl } from "@/components/ui/segmented";
import { browserTimeZone } from "@/lib/calendar/tz";
import { usePreferences } from "@/lib/preferences";
import { BookingsSection } from "./bookings-section";
import { ConnectionsSection } from "./connections-section";
import { HoursSection } from "./hours-section";
import { OrganizationSection } from "./organization-section";
import { InsightsSection } from "./insights-section";
import { PageSection } from "./page-section";
import { PreferencesSection } from "./preferences-section";
import { TimeOffSection } from "./time-off-section";
import type { SchedulingData } from "./types";
import { TypesSection } from "./types-section";

const TABS = [
  { value: "bookings", label: "Bookings" },
  { value: "links", label: "Booking links" },
  { value: "hours", label: "Availability" },
  { value: "page", label: "Booking page" },
  { value: "organization", label: "Organization" },
  { value: "connections", label: "Connections" },
  { value: "insights", label: "Insights" },
  { value: "preferences", label: "Preferences" },
] as const;
export type SchedulingTab = (typeof TABS)[number]["value"];

export interface OpenAt {
  tab: string | null;
  booking: string | null;
  /** "cancel" or "move": what the link that led here was for. */
  intent: string | null;
  zoom: string | null;
}

export function SchedulingSettings({ data, open }: { data: SchedulingData; open: OpenAt }) {
  const asked = open.tab === "types" ? "links" : open.tab;
  const tabs = TABS.filter((item) => item.value !== "organization" || data.organizations.some((entry) => entry.manages));
  const [tab, setTab] = React.useState<SchedulingTab>(tabs.find((item) => item.value === asked)?.value ?? "bookings");
  const { preferences } = usePreferences();
  const router = useRouter();
  const zoneSet = data.preferences.timeZoneSet;

  // Guests are offered hours in the host's zone, so it can't stay on the
  // default for someone who comes here before opening the calendar.
  React.useEffect(() => {
    if (zoneSet) return;
    void adoptTimeZoneAction(browserTimeZone()).then(() => router.refresh());
  }, [zoneSet, router]);

  const hour12 = preferences.timeFormat !== "24h";
  const clock = { zone: data.preferences.timeZone, hour12 };
  return (
    <>
      <div className="-mx-4 mb-8 mt-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <SegmentedControl
          options={tabs}
          value={tab}
          onValueChange={(value) => {
            setTab(value as SchedulingTab);
            window.history.replaceState(null, "", `?tab=${value}`);
          }}
          aria-label="Scheduling"
        />
      </div>
      <div className={tab === "bookings" || tab === "links" || tab === "insights" ? "max-w-5xl" : "max-w-3xl"}>
        {tab === "bookings" ? <BookingsSection data={data} clock={clock} openId={open.booking} intent={open.intent} /> : null}
        {tab === "links" ? <TypesSection data={data} /> : null}
        {tab === "hours" ? (
          <div className="space-y-10">
            <HoursSection hours={data.hours} timeZone={data.preferences.timeZone} hour12={hour12} />
            <TimeOffSection items={data.timeOff} zone={data.preferences.timeZone} hour12={hour12} />
          </div>
        ) : null}
        {tab === "page" ? <PageSection key={JSON.stringify(data.bookingPage)} data={data} /> : null}
        {tab === "organization" ? <OrganizationSection organizations={data.organizations} origin={data.origin} /> : null}
        {tab === "connections" ? <ConnectionsSection data={data} result={open.zoom} /> : null}
        {tab === "insights" ? <InsightsSection insights={data.insights} /> : null}
        {tab === "preferences" ? <PreferencesSection key={JSON.stringify(data.preferences)} data={data} /> : null}
      </div>
    </>
  );
}
