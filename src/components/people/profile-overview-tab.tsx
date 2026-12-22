"use client";

import * as React from "react";
import { AtSign, Building2, Briefcase, Lock, Pin, Plus, Star, Trash2, Users } from "lucide-react";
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
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { ContactProfile } from "@/lib/server/people/profile";
import { contactOp, relativeDay } from "./shared";

/**
 * Profile Overview tab — professional information, the identity ledger,
 * organization affiliations (current + previous roles) and explicit notes
 * with private/shared visibility. Everything editable, nothing speculative.
 */
export function ProfileOverviewTab({ profile, onChanged }: { profile: ContactProfile; onChanged: () => void }) {
  const [identityOpen, setIdentityOpen] = React.useState(false);
  const [affiliationOpen, setAffiliationOpen] = React.useState(false);
  const [orgOptions, setOrgOptions] = React.useState<{ id: string; name: string }[]>([]);

  React.useEffect(() => {
    if (!affiliationOpen) return;
    fetch("/api/people/organizations")
      .then((r) => r.json())
      .then((data) => {
        if (data.ok) setOrgOptions((data.organizations as { id: string; name: string }[]).map((o) => ({ id: o.id, name: o.name })));
      })
      .catch(() => undefined);
  }, [affiliationOpen]);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Identities */}
      <Card>
        <CardContent className="pt-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <AtSign className="size-4 text-muted-foreground" aria-hidden="true" />
              Identities
            </h2>
            <Button variant="ghost" size="sm" onClick={() => setIdentityOpen(true)}>
              <Plus aria-hidden="true" />
              Add
            </Button>
          </div>
          <ul className="mt-3 space-y-2">
            {profile.identities.map((identity) => (
              <li key={identity.id} className="flex items-center gap-2.5 text-sm">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border bg-surface text-2xs font-medium text-muted-foreground">
                  {identity.kind === "email" ? "@" : identity.kind === "phone" ? "#" : "ID"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">{identity.value}</span>
                  <span className="block text-xs text-subtle-foreground">
                    {identity.label}
                    {identity.isPrimary ? " · primary" : ""}
                    {` · from ${identity.source}`}
                    {identity.lastSeenAt ? ` · seen ${relativeDay(identity.lastSeenAt)}` : ""}
                  </span>
                </span>
                {!identity.isPrimary && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${identity.value}`}
                    onClick={async () => {
                      const result = await contactOp(profile.contact.id, { op: "remove-identity", identityId: identity.id });
                      if (result.ok) onChanged();
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-subtle-foreground">
            Every identity connects this person to their emails, meetings and invitations — matched exactly, never guessed.
          </p>
        </CardContent>
      </Card>

      {/* Affiliations */}
      <Card>
        <CardContent className="pt-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Building2 className="size-4 text-muted-foreground" aria-hidden="true" />
              Organizations
            </h2>
            <Button variant="ghost" size="sm" onClick={() => setAffiliationOpen(true)}>
              <Plus aria-hidden="true" />
              Add
            </Button>
          </div>
          <ul className="mt-3 space-y-2.5">
            {profile.affiliations.length === 0 ? (
              <li className="text-sm text-muted-foreground">No organizations affiliated yet.</li>
            ) : (
              profile.affiliations.map((affiliation) => (
                <li key={affiliation.id} className="flex items-center gap-2.5 text-sm">
                  <Briefcase className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{affiliation.organizationName}</span>
                    <span className="block text-xs text-subtle-foreground">
                      {affiliation.title || "Role not recorded"}
                      {` · ${affiliation.endDate ? `former (until ${relativeDay(affiliation.endDate)})` : "current"}`}
                    </span>
                  </span>
                  {affiliation.isPrimary ? (
                    <span className="flex items-center gap-1 text-xs text-brand-700">
                      <Star className="size-3 fill-brand-500 text-brand-500" aria-hidden="true" />
                      Primary
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={async () => {
                        const result = await contactOp(profile.contact.id, {
                          op: "set-primary-affiliation",
                          affiliationId: affiliation.id,
                        });
                        if (result.ok) onChanged();
                      }}
                    >
                      Make primary
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${affiliation.organizationName}`}
                    onClick={async () => {
                      const result = await contactOp(profile.contact.id, { op: "remove-affiliation", affiliationId: affiliation.id });
                      if (result.ok) onChanged();
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              ))
            )}
          </ul>
        </CardContent>
      </Card>

      {/* Notes */}
      <Card className="lg:col-span-2">
        <CardContent className="pt-5">
          <NotesEditor profile={profile} onChanged={onChanged} />
        </CardContent>
      </Card>

      <IdentityDialog open={identityOpen} onOpenChange={setIdentityOpen} profile={profile} onSaved={onChanged} />
      <AffiliationDialog
        open={affiliationOpen}
        onOpenChange={setAffiliationOpen}
        orgOptions={orgOptions}
        profile={profile}
        onSaved={onChanged}
      />
    </div>
  );
}

/* ─── Notes editor ──────────────────────────────────────────────────────── */

function NotesEditor({ profile, onChanged }: { profile: ContactProfile; onChanged: () => void }) {
  const { toast } = useToast();
  const [newBody, setNewBody] = React.useState("");
  const [newVisibility, setNewVisibility] = React.useState<"private" | "shared">("private");
  const [busy, setBusy] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editingBody, setEditingBody] = React.useState("");

  async function addNote() {
    if (busy || !newBody.trim()) return;
    setBusy(true);
    try {
      const result = await contactOp(profile.contact.id, {
        op: "add-note",
        note: { body: newBody.trim(), visibility: newVisibility },
      });
      if (result.ok) {
        setNewBody("");
        onChanged();
      } else {
        toast({ title: "Couldn't save the note", description: result.message, variant: "danger" });
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(noteId: string) {
    if (busy || !editingBody.trim()) return;
    setBusy(true);
    try {
      const result = await contactOp(profile.contact.id, { op: "update-note", noteId, body: editingBody.trim() });
      if (result.ok) {
        setEditingId(null);
        setEditingBody("");
        onChanged();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <Users className="size-4 text-muted-foreground" aria-hidden="true" />
        Notes
      </h2>

      {profile.notes.length > 0 && (
        <ul className="mt-3 space-y-2.5">
          {profile.notes.map((note) => (
            <li key={note.id} className={cn("rounded-lg border bg-surface px-3.5 py-3", note.pinned && "border-brand-200")}>
              {editingId === note.id ? (
                <div className="space-y-2">
                  <textarea
                    className="w-full rounded-lg border border-border-strong bg-background px-3 py-2 text-sm text-foreground shadow-xs focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/15"
                    rows={3}
                    value={editingBody}
                    onChange={(e) => setEditingBody(e.target.value)}
                    aria-label="Edit note"
                  />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void saveEdit(note.id)} disabled={busy}>
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">{note.body}</p>
                    <p className="mt-1.5 flex items-center gap-2 text-xs text-subtle-foreground">
                      {note.visibility === "private" ? (
                        <span className="flex items-center gap-1">
                          <Lock className="size-3" aria-hidden="true" />
                          Private
                        </span>
                      ) : (
                        <span className="flex items-center gap-1">
                          <Users className="size-3" aria-hidden="true" />
                          Shared
                        </span>
                      )}
                      {` · updated ${relativeDay(note.updatedAt)}`}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={note.pinned ? "Unpin note" : "Pin note"}
                      onClick={async () => {
                        const result = await contactOp(profile.contact.id, { op: "update-note", noteId: note.id, pinned: !note.pinned });
                        if (result.ok) onChanged();
                      }}
                    >
                      <Pin className={cn(note.pinned && "fill-brand-500 text-brand-500")} aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Edit note"
                      onClick={() => {
                        setEditingId(note.id);
                        setEditingBody(note.body);
                      }}
                    >
                      <span className="text-xs font-medium">Edit</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Delete note"
                      onClick={async () => {
                        const result = await contactOp(profile.contact.id, { op: "delete-note", noteId: note.id });
                        if (result.ok) onChanged();
                      }}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 rounded-lg border border-dashed border-border-strong bg-surface/50 p-3">
        <textarea
          className="w-full resize-y rounded-lg border border-border-strong bg-background px-3 py-2 text-sm text-foreground shadow-xs focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/15"
          rows={2}
          placeholder={`A note about ${profile.contact.name} — context you'll want before the next conversation.`}
          value={newBody}
          maxLength={8000}
          onChange={(event) => setNewBody(event.target.value)}
          aria-label="New note"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <Select value={newVisibility} onValueChange={(v) => setNewVisibility(v as "private" | "shared")}>
            <SelectTrigger aria-label="Note visibility" className="w-40">
              {newVisibility === "private" ? "Private — only me" : "Shared — workspace"}
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="private">Private — only me</SelectItem>
              <SelectItem value="shared">Shared — workspace</SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" onClick={() => void addNote()} disabled={busy || !newBody.trim()}>
            {busy ? "Saving…" : "Add note"}
          </Button>
        </div>
        <p className="mt-2 text-xs text-subtle-foreground">
          Private notes never leave your account — excluded from exports and AI briefings about other people.
        </p>
      </div>
    </div>
  );
}

/* ─── Add identity dialog ───────────────────────────────────────────────── */

function IdentityDialog({
  open,
  onOpenChange,
  profile,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: ContactProfile;
  onSaved: () => void;
}) {
  const [kind, setKind] = React.useState<"email" | "phone">("email");
  const [value, setValue] = React.useState("");
  const [label, setLabel] = React.useState("work");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (busy || !value.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await contactOp(profile.contact.id, {
        op: "add-identity",
        identity: { kind, value: value.trim(), label },
      });
      if (!result.ok) {
        setError(result.message ?? "That identity couldn't be added.");
        return;
      }
      setValue("");
      onSaved();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add an identity</DialogTitle>
          <DialogDescription>
            Another email address or phone number for {profile.contact.name}. Their history across all identities
            combines into this one profile.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Type" htmlFor="identity-kind">
              <Select value={kind} onValueChange={(v) => setKind(v as "email" | "phone")}>
                <SelectTrigger id="identity-kind">
                  {kind === "email" ? "Email address" : "Phone number"}
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="email">Email address</SelectItem>
                  <SelectItem value="phone">Phone number</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Label" htmlFor="identity-label">
              <Select value={label} onValueChange={setLabel}>
                <SelectTrigger id="identity-label">{label}</SelectTrigger>
                <SelectContent>
                  <SelectItem value="work">work</SelectItem>
                  <SelectItem value="personal">personal</SelectItem>
                  <SelectItem value="mobile">mobile</SelectItem>
                  <SelectItem value="other">other</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field label={kind === "email" ? "Email address" : "Phone number"} htmlFor="identity-value" required>
            <Input
              id="identity-value"
              type={kind === "email" ? "email" : "tel"}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={kind === "email" ? "sarah@othercompany.com" : "+1 555 000 0000"}
            />
          </Field>
          {error && <p className="text-sm text-danger-600">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !value.trim()}>
            {busy ? "Adding…" : "Add identity"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─── Add affiliation dialog ────────────────────────────────────────────── */

function AffiliationDialog({
  open,
  onOpenChange,
  orgOptions,
  profile,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgOptions: { id: string; name: string }[];
  profile: ContactProfile;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [organizationId, setOrganizationId] = React.useState("");
  const [organizationName, setOrganizationName] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [isCurrent, setIsCurrent] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await contactOp(profile.contact.id, {
        op: "add-affiliation",
        ...(organizationId
          ? { organizationId }
          : organizationName.trim()
            ? { organizationName: organizationName.trim() }
            : {}),
        title: title.trim(),
        endDate: isCurrent ? null : new Date().toISOString(),
      });
      if (!result.ok) {
        setError(result.message ?? "The affiliation couldn't be added.");
        return;
      }
      setOrganizationId("");
      setOrganizationName("");
      setTitle("");
      onSaved();
      onOpenChange(false);
      toast({ title: "Affiliation added", variant: "success" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add an organization</DialogTitle>
          <DialogDescription>
            {profile.contact.name}&apos;s role at a client, partner or employer — current or previous. Affiliations never
            create MeetingOS workspaces.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Organization" htmlFor="affiliation-org" required>
            <Select value={organizationId || "__new__"} onValueChange={(v) => setOrganizationId(v === "__new__" ? "" : v)}>
              <SelectTrigger id="affiliation-org">
                {organizationId ? (orgOptions.find((o) => o.id === organizationId)?.name ?? "New organization") : "New organization"}
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__new__">New organization…</SelectItem>
                {orgOptions.map((org) => (
                  <SelectItem key={org.id} value={org.id}>
                    {org.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {!organizationId && (
            <Field label="New organization name" htmlFor="affiliation-org-name" required>
              <Input
                id="affiliation-org-name"
                value={organizationName}
                onChange={(event) => setOrganizationName(event.target.value)}
                placeholder="Acme Industries"
                maxLength={160}
              />
            </Field>
          )}
          <Field label="Role / title" htmlFor="affiliation-title">
            <Input
              id="affiliation-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Program Lead"
              maxLength={120}
            />
          </Field>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={isCurrent} onChange={(event) => setIsCurrent(event.target.checked)} />
            Current role
          </label>
          {error && <p className="text-sm text-danger-600">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || (!organizationId && !organizationName.trim())}>
            {busy ? "Adding…" : "Add affiliation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
