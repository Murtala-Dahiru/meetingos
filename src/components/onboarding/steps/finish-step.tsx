"use client";

import { CheckCircle2 } from "lucide-react";
import type { StepProps } from "../onboarding-wizard";

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-baseline sm:justify-between">
      <dt className="text-xs font-medium text-subtle-foreground">{label}</dt>
      <dd className="text-sm font-medium text-foreground">{value}</dd>
    </div>
  );
}

export function FinishStep({ draft }: StepProps) {
  const timeFormatLabel = draft.timeFormat === "12h" ? "12-hour clock" : "24-hour clock";
  const weekStartLabel = draft.weekStart === "monday" ? "Weeks start on Monday" : "Weeks start on Sunday";
  const workspaceLabel =
    draft.orgMode === "create"
      ? draft.orgName.trim()
      : `Joining with code ${draft.joinCode.trim().toUpperCase()}`;

  return (
    <div>
      <div className="flex items-center gap-3.5">
        <span className="flex size-10 items-center justify-center rounded-full border border-success-200 bg-success-50 text-success-600">
          <CheckCircle2 className="size-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            Your workspace is ready
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Here&apos;s everything we set up. All of it is editable later in Settings.
          </p>
        </div>
      </div>

      <dl className="mt-7 divide-y rounded-xl border">
        <SummaryRow label="Name" value={draft.name.trim() || "Not set"} />
        {draft.email.trim() ? <SummaryRow label="Email" value={draft.email.trim()} /> : null}
        {draft.role ? <SummaryRow label="Role" value={draft.role} /> : null}
        <SummaryRow label="Organization" value={workspaceLabel} />
        <SummaryRow label="Preferences" value={`${timeFormatLabel} · ${weekStartLabel}`} />
      </dl>

      <p className="mt-6 text-xs leading-relaxed text-subtle-foreground">
        Saved to this device for now — your profile and preferences sync to your account once
        the backend ships.
      </p>
    </div>
  );
}
