"use client";

import * as React from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { profileRoles, timezones, formatTimezoneLabel } from "@/lib/config";
import type { StepProps } from "../onboarding-wizard";

export function ProfileStep({ draft, errors, patch }: StepProps) {
  // Pre-fill the detected time zone when the browser reports one we know.
  React.useEffect(() => {
    if (draft.timezone) return;
    try {
      const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (timezones.includes(detected)) patch({ timezone: detected });
    } catch {
      // Time zone detection unavailable — leave the field unset.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight text-foreground">
        Set up your personal profile
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        This is how you&apos;ll appear in meetings, threads, and memories across MeetingOS.
      </p>

      <div className="mt-7 space-y-5">
        <Field label="Full name" htmlFor="onboarding-name" error={errors.name} required>
          <Input
            autoComplete="name"
            placeholder="Ada Lovelace"
            value={draft.name}
            onChange={(event) => patch({ name: event.target.value })}
          />
        </Field>

        <Field
          label="Work email"
          htmlFor="onboarding-email"
          error={errors.email}
          optional
          description="Used for invites and account recovery once the backend ships."
        >
          <Input
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={draft.email}
            onChange={(event) => patch({ email: event.target.value })}
          />
        </Field>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="onboarding-role" className="text-sm font-medium text-foreground">
              Role
            </label>
            <span className="text-xs text-subtle-foreground">Optional</span>
          </div>
          <Select value={draft.role} onValueChange={(role) => patch({ role })}>
            <SelectTrigger id="onboarding-role">
              <SelectValue placeholder="Select your role" />
            </SelectTrigger>
            <SelectContent>
              {profileRoles.map((role) => (
                <SelectItem key={role} value={role}>
                  {role}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="onboarding-timezone" className="text-sm font-medium text-foreground">
              Time zone
            </label>
            <span className="text-xs text-subtle-foreground">Optional</span>
          </div>
          <Select value={draft.timezone} onValueChange={(timezone) => patch({ timezone })}>
            <SelectTrigger id="onboarding-timezone">
              <SelectValue placeholder="Select a time zone" />
            </SelectTrigger>
            <SelectContent>
              {timezones.map((zone) => (
                <SelectItem key={zone} value={zone}>
                  {formatTimezoneLabel(zone)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-subtle-foreground">
            Detected from your device — change it if you work across regions.
          </p>
        </div>
      </div>
    </div>
  );
}
