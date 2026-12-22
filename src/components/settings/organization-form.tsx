"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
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
import { organizationTypes } from "@/lib/config";
import { usePreferences } from "@/lib/preferences";
import { useAccount, type OrgSummary } from "@/lib/account-context";
import { validateOrganizationName } from "@/lib/validation";
import { orgApi } from "@/components/settings/org-api";

/**
 * Active organization settings (server-backed): rename, create another
 * organization, delete. "Organization type" remains a display preference
 * stored on this device.
 */
export function OrganizationForm() {
  const account = useAccount();
  const org = account?.activeOrganization;
  if (!org) return null;
  // Remount when the active organization (or its name) changes, so local form
  // state always starts from the server's values.
  return <OrganizationFormBody key={`${org.organizationId}:${org.name}`} org={org} />;
}

function OrganizationFormBody({ org }: { org: OrgSummary }) {
  const router = useRouter();
  const { preferences, hydrated, updateWorkspace } = usePreferences();
  const { toast } = useToast();
  const canRename = org.role === "owner" || org.role === "admin";
  const canDelete = org.role === "owner" && !org.personal;

  const [name, setName] = React.useState(org.name);
  const [type, setType] = React.useState("");
  const [error, setError] = React.useState<string>();
  const [saving, setSaving] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newError, setNewError] = React.useState<string>();
  const [creating, setCreating] = React.useState(false);
  const [confirm, setConfirm] = React.useState("");
  const [deleting, setDeleting] = React.useState(false);

  const synced = React.useRef(false);
  React.useEffect(() => {
    if (hydrated && !synced.current) {
      synced.current = true;
      setType(preferences.workspace.type);
    }
  }, [hydrated, preferences.workspace]);

  async function handleSave() {
    const nextError = validateOrganizationName(name) ?? undefined;
    setError(nextError);
    if (nextError) return;
    updateWorkspace({ type });
    if (!canRename || name.trim() === org.name) {
      toast({ title: "Saved", variant: "success" });
      return;
    }
    setSaving(true);
    const result = await orgApi(`/api/orgs/${org.organizationId}`, { method: "PATCH", body: { name } });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast({ title: "Organization renamed", variant: "success" });
    router.refresh();
  }

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextError = validateOrganizationName(newName) ?? undefined;
    setNewError(nextError);
    if (nextError) return;
    setCreating(true);
    const result = await orgApi<{ id: string }>("/api/orgs", { method: "POST", body: { name: newName } });
    setCreating(false);
    if (!result.ok) {
      setNewError(result.message);
      return;
    }
    setNewName("");
    toast({ title: "Organization created", description: "You're now working in it.", variant: "success" });
    router.refresh();
  }

  async function handleDelete() {
    setDeleting(true);
    const result = await orgApi(`/api/orgs/${org.organizationId}`, { method: "DELETE", body: { confirmName: confirm } });
    setDeleting(false);
    if (!result.ok) {
      toast({ title: "Not deleted", description: result.message, variant: "danger" });
      return;
    }
    toast({ title: "Organization deleted", variant: "success" });
    setConfirm("");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border bg-background p-5 shadow-xs sm:p-6">
        <div className="space-y-5">
          <Field
            label="Organization name"
            htmlFor="settings-org-name"
            error={error}
            description={
              canRename
                ? "Shown in the workspace switcher and on shared content."
                : "Only owners and admins can rename the organization."
            }
          >
            <Input
              placeholder="Acme, Inc."
              value={name}
              disabled={!canRename}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <label htmlFor="settings-org-type" className="text-sm font-medium text-foreground">
                Organization type
              </label>
              <span className="text-xs text-subtle-foreground">Optional · saved on this device</span>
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
          <Button onClick={handleSave} loading={saving}>Save organization</Button>
        </div>
      </div>

      <form onSubmit={handleCreate} className="rounded-xl border bg-background p-5 shadow-xs sm:p-6">
        <p className="text-sm font-semibold text-foreground">Create a new organization</p>
        <p className="mt-1 max-w-lg text-sm leading-relaxed text-muted-foreground">
          A separate workspace for a team or company. You&apos;ll be its owner; your personal
          workspace stays as it is.
        </p>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start">
          <div className="flex-1">
            <Field label="Name" htmlFor="new-org-name" error={newError}>
              <Input placeholder="Acme, Inc." value={newName} onChange={(e) => setNewName(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" className="sm:mt-6" loading={creating}>Create organization</Button>
        </div>
      </form>

      <div className="rounded-xl border border-danger-200 bg-danger-50/40 p-5 sm:p-6">
        <p className="text-sm font-semibold text-foreground">Danger zone</p>
        <p className="mt-1 max-w-lg text-sm leading-relaxed text-muted-foreground">
          {org.personal
            ? "Your personal workspace can't be deleted."
            : canDelete
              ? `Deleting ${org.name} permanently removes its meetings, calendar events and memberships. This can't be undone. Type the organization's name to confirm.`
              : "Only an owner can delete this organization."}
        </p>
        {canDelete ? (
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Input
              aria-label="Type the organization name to confirm"
              placeholder={org.name}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="sm:max-w-xs"
            />
            <Button
              variant="destructive"
              size="sm"
              disabled={confirm.trim() !== org.name}
              loading={deleting}
              onClick={handleDelete}
            >
              Delete organization
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
