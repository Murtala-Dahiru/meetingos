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
import { Tooltip } from "@/components/ui/tooltip";
import { organizationTypes } from "@/lib/config";
import { usePreferences } from "@/lib/preferences";
import { validateOrganizationName } from "@/lib/validation";

export function OrganizationForm() {
  const { preferences, hydrated, updateWorkspace } = usePreferences();
  const { toast } = useToast();

  const [name, setName] = React.useState("");
  const [type, setType] = React.useState("");
  const [error, setError] = React.useState<string>();

  const synced = React.useRef(false);
  React.useEffect(() => {
    if (hydrated && !synced.current) {
      synced.current = true;
      setName(preferences.workspace.name);
      setType(preferences.workspace.type);
    }
  }, [hydrated, preferences.workspace]);

  function handleSave() {
    const nextError = validateOrganizationName(name) ?? undefined;
    setError(nextError);
    if (nextError) return;

    updateWorkspace({ name: name.trim(), type, kind: "organization" });
    toast({
      title: "Organization saved",
      description: "Saved on this device — it syncs to your account once the backend ships.",
      variant: "success",
    });
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border bg-background p-5 shadow-xs sm:p-6">
        <div className="space-y-5">
          <Field
            label="Organization name"
            htmlFor="settings-org-name"
            error={error}
            description="Shown in the workspace switcher and on shared content."
          >
            <Input
              placeholder="Acme, Inc."
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <label htmlFor="settings-org-type" className="text-sm font-medium text-foreground">
                Organization type
              </label>
              <span className="text-xs text-subtle-foreground">Optional</span>
            </div>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger id="settings-org-type">
                <SelectValue placeholder="Select an organization type" />
              </SelectTrigger>
              <SelectContent>
                {organizationTypes.map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="mt-6 flex justify-end border-t pt-5">
          <Button onClick={handleSave}>Save organization</Button>
        </div>
      </div>

      <div className="rounded-xl border border-danger-200 bg-danger-50/40 p-5 sm:p-6">
        <p className="text-sm font-semibold text-foreground">Danger zone</p>
        <p className="mt-1 max-w-lg text-sm leading-relaxed text-muted-foreground">
          Deleting an organization removes its meetings, memory, and members. This action is
          irreversible and becomes available with the organization module.
        </p>
        <div className="mt-4">
          <Tooltip content="Requires the organization backend, arriving in a future phase">
            <Button variant="destructive" size="sm" disabled>
              Delete organization
            </Button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
