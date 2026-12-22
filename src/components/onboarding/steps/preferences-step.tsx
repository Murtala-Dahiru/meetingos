"use client";

import { SegmentedControl } from "@/components/ui/segmented";
import type { StepProps } from "../onboarding-wizard";

export function PreferencesStep({ draft, patch }: StepProps) {
  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight text-foreground">
        Choose your workspace preferences
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Small things that make the workspace feel like yours. You can refine everything later in
        Settings.
      </p>

      <div className="mt-7 divide-y rounded-xl border">
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">Time format</p>
            <p className="mt-0.5 text-xs text-subtle-foreground">
              How times appear across the calendar, inbox, and recaps.
            </p>
          </div>
          <SegmentedControl
            aria-label="Time format"
            value={draft.timeFormat}
            onValueChange={(timeFormat) => patch({ timeFormat })}
            options={[
              { value: "12h", label: "12-hour" },
              { value: "24h", label: "24-hour" },
            ]}
          />
        </div>
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">Start of week</p>
            <p className="mt-0.5 text-xs text-subtle-foreground">
              The first column in calendar and agenda views.
            </p>
          </div>
          <SegmentedControl
            aria-label="Start of week"
            value={draft.weekStart}
            onValueChange={(weekStart) => patch({ weekStart })}
            options={[
              { value: "monday", label: "Monday" },
              { value: "sunday", label: "Sunday" },
            ]}
          />
        </div>
      </div>

      <p className="mt-6 text-xs leading-relaxed text-subtle-foreground">
        Notifications, language, and accessibility preferences live in{" "}
        <span className="font-medium text-foreground">Settings → Appearance</span> once you&apos;re in
        the workspace.
      </p>
    </div>
  );
}
