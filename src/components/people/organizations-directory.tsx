"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, Globe, MapPin, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type { OrganizationCard } from "@/lib/server/people/organizations";
import { AVATAR_TOKENS } from "@/lib/server/people/model";
import { OrgAvatar } from "./shared";
import { cn } from "@/lib/utils";

/**
 * Organizations directory — professional entities (clients, partners,
 * suppliers), their people, and links into org profiles. These are contact
 * organizations, not MeetingOS tenants.
 */
export function OrganizationsDirectory({ initialOrganizations }: { initialOrganizations: OrganizationCard[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const [orgs, setOrgs] = React.useState(initialOrganizations);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [form, setForm] = React.useState({ name: "", website: "", industry: "", location: "", description: "", logoToken: "brand" });
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (busy || !form.name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/people/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await response.json();
      if (!data.ok) {
        setError(data.message ?? "The organization couldn't be saved.");
        return;
      }
      toast({ title: "Organization added", variant: "success" });
      setCreateOpen(false);
      setForm({ name: "", website: "", industry: "", location: "", description: "", logoToken: "brand" });
      const refreshed = await fetch("/api/people/organizations").then((r) => r.json());
      if (refreshed.ok) setOrgs(refreshed.organizations as OrganizationCard[]);
      router.refresh();
    } catch {
      setError("The request was interrupted. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {orgs.length} organization{orgs.length === 1 ? "" : "s"} across your network.
        </p>
        <Button size="sm" variant="outline" onClick={() => setCreateOpen(true)}>
          <Plus aria-hidden="true" />
          New organization
        </Button>
      </div>

      <div className="mt-5">
        {orgs.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="No organizations yet"
            description="Organizations group the companies and teams behind your contacts — add one, or let contact creation do it for you."
            actions={
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus aria-hidden="true" />
                Add an organization
              </Button>
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {orgs.map((org) => (
              <Link
                key={org.id}
                href={`/people/org/${org.id}`}
                className="rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 hover:border-brand-200 [&>div]:h-full"
              >
                <Card className="h-full transition-colors hover:border-brand-200">
                  <CardContent className="pt-5">
                    <div className="flex items-start gap-3">
                      <OrgAvatar name={org.name} token={org.logoToken} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-foreground">{org.name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {org.industry ?? "Industry not set"}
                          {org.location ? ` · ${org.location}` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 space-y-1 text-xs text-subtle-foreground">
                      {org.website ? (
                        <p className="flex items-center gap-1.5 truncate">
                          <Globe className="size-3 shrink-0" aria-hidden="true" />
                          {org.website.replace(/^https?:\/\//, "")}
                        </p>
                      ) : null}
                      {org.location ? (
                        <p className="flex items-center gap-1.5 truncate">
                          <MapPin className="size-3 shrink-0" aria-hidden="true" />
                          {org.location}
                        </p>
                      ) : null}
                    </div>
                    <div className="mt-3 border-t border-border pt-2.5 text-xs text-muted-foreground">
                      {org.peopleCount > 0 ? (
                        <span>
                          {org.peopleCount} {org.peopleCount === 1 ? "person" : "people"}
                          {org.primaryPeople.length ? ` · ${org.primaryPeople.slice(0, 2).join(", ")}` : ""}
                        </span>
                      ) : (
                        <span>No people affiliated yet</span>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New organization</DialogTitle>
            <DialogDescription>
              A professional entity — client, partner, supplier — associated with people and interactions. Separate from
              MeetingOS workspaces.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Field label="Name" htmlFor="org-name" required>
              <Input
                id="org-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Northwind Traders"
                maxLength={160}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Industry" htmlFor="org-industry">
                <Input
                  id="org-industry"
                  value={form.industry}
                  onChange={(e) => setForm((f) => ({ ...f, industry: e.target.value }))}
                  placeholder="Retail logistics"
                  maxLength={120}
                />
              </Field>
              <Field label="Website" htmlFor="org-website">
                <Input
                  id="org-website"
                  value={form.website}
                  onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))}
                  placeholder="https://example.com"
                  maxLength={300}
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Location" htmlFor="org-location">
                <Input
                  id="org-location"
                  value={form.location}
                  onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
                  placeholder="Chicago, IL"
                  maxLength={160}
                />
              </Field>
              <Field label="Badge color" htmlFor="org-logo-token">
                <div className="flex gap-1.5 pt-1.5">
                  {AVATAR_TOKENS.map((token) => (
                    <button
                      key={token}
                      type="button"
                      aria-label={`Badge color ${token}`}
                      aria-pressed={form.logoToken === token}
                      onClick={() => setForm((f) => ({ ...f, logoToken: token }))}
                      className={cn(
                        "size-6 rounded-full border-2 transition-transform",
                        {
                          brand: "bg-brand-500",
                          sky: "bg-sky-500",
                          emerald: "bg-emerald-500",
                          amber: "bg-amber-500",
                          violet: "bg-violet-500",
                          rose: "bg-rose-500",
                          slate: "bg-slate-500",
                        }[token],
                        form.logoToken === token ? "scale-110 border-foreground" : "border-transparent hover:scale-105",
                      )}
                    />
                  ))}
                </div>
              </Field>
            </div>
            <Field label="Description" htmlFor="org-description">
              <Input
                id="org-description"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="What this organization is to you"
                maxLength={4000}
              />
            </Field>
            {error && <p className="text-sm text-danger-600">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void submit()} disabled={busy || !form.name.trim()}>
              {busy ? "Saving…" : "Add organization"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
