"use client";

import * as React from "react";
import { CheckboxLabel } from "@/components/ui/checkbox";
import { SegmentedControl } from "@/components/ui/segmented";
import type { Preferences } from "@/lib/preferences";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { StepHeading } from "./step-heading";

export interface PreferencesValues {
  hours: { days: number[]; start: number; end: number } | null;
  followUpReminders: boolean;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const time = "h-9 rounded-lg border border-border-strong bg-background px-2.5 text-sm tabular-nums text-foreground shadow-xs focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/15";

export function PreferencesStep({ heading, timeFormat, weekStart, onDisplay, detailedHours, values, onChange }: {
  heading: React.Ref<HTMLHeadingElement>;
  timeFormat: Preferences["timeFormat"];
  weekStart: Preferences["weekStart"];
  onDisplay: (patch: Partial<Pick<Preferences, "timeFormat" | "weekStart">>) => void;
  /** The person set different hours per day in Calendar. This simple form would flatten them. */
  detailedHours: boolean;
  values: PreferencesValues;
  onChange: React.Dispatch<React.SetStateAction<PreferencesValues>>;
}) {
  const { theme, setTheme } = useTheme();
  const { hours } = values;
  const setHours = (patch: Partial<NonNullable<PreferencesValues["hours"]>>) => onChange((current) => ({ ...current, hours: current.hours && { ...current.hours, ...patch } }));
  const setTime = (key: "start" | "end", value: string) => {
    const [hour, minute] = value.split(":").map(Number);
    if (Number.isInteger(hour) && Number.isInteger(minute)) setHours({ [key]: hour! * 60 + minute! });
  };
  const order = weekStart === "sunday" ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0];
  return (
    <>
      <StepHeading ref={heading} title="What does your week look like?">People who book time with you are only offered these hours. All of this can be changed in Settings.</StepHeading>
      <div className="mt-9 divide-y border-y">
        {detailedHours || !hours ? (
          <Row title="Working hours" text="You have set detailed hours in Calendar. They stay as they are." />
        ) : (
          <div className="space-y-4 py-5">
            <p className="text-sm font-medium text-foreground" id="setup-days">Working hours</p>
            <div role="group" aria-labelledby="setup-days" className="flex flex-wrap gap-1.5">
              {order.map((day) => {
                const on = hours.days.includes(day);
                return (
                  <button key={day} type="button" aria-pressed={on} aria-label={DAYS[day]} onClick={() => setHours({ days: on ? hours.days.filter((item) => item !== day) : [...hours.days, day] })} className={cn("h-11 min-w-11 rounded-lg border px-2.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:h-9", on ? "border-brand-600 bg-brand-600 text-white" : "border-border-strong text-muted-foreground hover:bg-surface")}>
                    {DAYS[day]!.slice(0, 3)}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
              <input type="time" step={900} aria-label="Start of the working day" className={time} value={clock(hours.start)} onChange={(event) => setTime("start", event.target.value)} />
              to
              <input type="time" step={900} aria-label="End of the working day" className={time} value={clock(Math.min(hours.end, 1439))} onChange={(event) => setTime("end", event.target.value)} />
            </div>
          </div>
        )}
        <div className="py-5">
          <CheckboxLabel id="setup-reminders" label="Remind me when a follow-up is due" checked={values.followUpReminders} onCheckedChange={(checked) => onChange((current) => ({ ...current, followUpReminders: checked === true }))} />
        </div>
        <Row title="Time format">
          <SegmentedControl aria-label="Time format" value={timeFormat} onValueChange={(value) => onDisplay({ timeFormat: value })} options={[{ value: "12h", label: "12-hour" }, { value: "24h", label: "24-hour" }]} />
        </Row>
        <Row title="Start of the week">
          <SegmentedControl aria-label="Start of the week" value={weekStart} onValueChange={(value) => onDisplay({ weekStart: value })} options={[{ value: "monday", label: "Monday" }, { value: "sunday", label: "Sunday" }]} />
        </Row>
        <Row title="Theme">
          <SegmentedControl aria-label="Theme" value={theme} onValueChange={(value) => setTheme(value as ThemePreference)} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }]} />
        </Row>
      </div>
    </>
  );
}

function Row({ title, text, children }: { title: string; text?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-sm font-medium text-foreground">{title}</p>
        {text ? <p className="mt-0.5 text-sm text-muted-foreground">{text}</p> : null}
      </div>
      {children}
    </div>
  );
}
