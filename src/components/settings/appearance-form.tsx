"use client";

import { SegmentedControl } from "@/components/ui/segmented";
import { usePreferences } from "@/lib/preferences";

export function AppearanceForm() {
  const { preferences, update } = usePreferences();

  return (
    <div className="rounded-xl border bg-background shadow-xs">
      <div className="divide-y">
        <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">Time format</p>
            <p className="mt-0.5 text-xs leading-relaxed text-subtle-foreground">
              How times appear across the calendar, inbox, and recaps.
            </p>
          </div>
          <SegmentedControl
            aria-label="Time format"
            value={preferences.timeFormat}
            onValueChange={(timeFormat) => update({ timeFormat })}
            options={[
              { value: "12h", label: "12-hour" },
              { value: "24h", label: "24-hour" },
            ]}
          />
        </div>
        <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">Start of week</p>
            <p className="mt-0.5 text-xs leading-relaxed text-subtle-foreground">
              The first column in calendar and agenda views.
            </p>
          </div>
          <SegmentedControl
            aria-label="Start of week"
            value={preferences.weekStart}
            onValueChange={(weekStart) => update({ weekStart })}
            options={[
              { value: "monday", label: "Monday" },
              { value: "sunday", label: "Sunday" },
            ]}
          />
        </div>
      </div>
      <p className="border-t px-5 py-4 text-xs leading-relaxed text-subtle-foreground">
        Changes apply instantly and are saved on this device — the calendar month view already
        respects them.
      </p>
    </div>
  );
}
