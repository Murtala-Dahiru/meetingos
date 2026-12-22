"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { formatTimezoneLabel, profileRoles, timezones } from "@/lib/config";
import { usePreferences } from "@/lib/preferences";
import { validateEmail, validateName } from "@/lib/validation";

export function ProfileForm() {
  const { preferences, hydrated, updateProfile } = usePreferences();
  const { toast } = useToast();

  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState("");
  const [timezone, setTimezone] = React.useState("");
  const [errors, setErrors] = React.useState<{ name?: string; email?: string }>({});

  // Pull stored values in once preferences have hydrated.
  const synced = React.useRef(false);
  React.useEffect(() => {
    if (hydrated && !synced.current) {
      synced.current = true;
      setName(preferences.profile.name);
      setEmail(preferences.profile.email);
      setRole(preferences.profile.role);
      setTimezone(preferences.profile.timezone);
    }
  }, [hydrated, preferences.profile]);

  function handleSave() {
    const nextErrors = {
      name: (validateName(name) ?? undefined) || undefined,
      email: email.trim() ? (validateEmail(email) ?? undefined) : undefined,
    };
    setErrors(nextErrors);
    if (nextErrors.name || nextErrors.email) return;

    updateProfile({ name: name.trim(), email: email.trim(), role, timezone });
    toast({
      title: "Profile saved",
      description: "Saved on this device — it syncs to your account once the backend ships.",
      variant: "success",
    });
  }

  return (
    <div className="rounded-xl border bg-background p-5 shadow-xs sm:p-6">
      <div className="space-y-5">
        <Field label="Full name" htmlFor="settings-profile-name" error={errors.name} required>
          <Input
            autoComplete="name"
            placeholder="Ada Lovelace"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>

        <Field
          label="Email"
          htmlFor="settings-profile-email"
          error={errors.email}
          optional
          description="Used for invites and account recovery once the backend ships."
        >
          <Input
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="settings-profile-role" className="text-sm font-medium text-foreground">
              Role
            </label>
            <span className="text-xs text-subtle-foreground">Optional</span>
          </div>
          <Select value={role} onValueChange={setRole}>
            <SelectTrigger id="settings-profile-role">
              <SelectValue placeholder="Select your role" />
            </SelectTrigger>
            <SelectContent>
              {profileRoles.map((item) => (
                <SelectItem key={item} value={item}>
                  {item}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="settings-profile-timezone" className="text-sm font-medium text-foreground">
              Time zone
            </label>
            <span className="text-xs text-subtle-foreground">Optional</span>
          </div>
          <Select value={timezone} onValueChange={setTimezone}>
            <SelectTrigger id="settings-profile-timezone">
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
        </div>
      </div>

      <div className="mt-6 flex justify-end border-t pt-5">
        <Button onClick={handleSave}>Save profile</Button>
      </div>
    </div>
  );
}
