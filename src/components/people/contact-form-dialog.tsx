"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import type { ContactProfile } from "@/lib/server/people/profile";
import type { DirectoryFilterOptions } from "./people-directory";
import { AVATAR_TOKENS } from "@/lib/server/people/model";
import { cn } from "@/lib/utils";

/**
 * Contact creation & editing — one calm form: identity, role, organization
 * affiliation and tags. No CRM field sprawl; everything else (notes,
 * identities, timeline) lives on the profile. The form body mounts fresh
 * each time the dialog opens, so state initializes directly from props —
 * no reset effects.
 */

const TOKEN_SWATCHES: Record<string, string> = {
  brand: "bg-brand-500",
  sky: "bg-sky-500",
  emerald: "bg-emerald-500",
  amber: "bg-amber-500",
  violet: "bg-violet-500",
  rose: "bg-rose-500",
  slate: "bg-slate-500",
};

export function ContactFormDialog({
  open,
  onOpenChange,
  filterOptions,
  profile,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filterOptions: DirectoryFilterOptions;
  /** When set, the dialog edits this contact instead of creating one. */
  profile?: ContactProfile;
  onSaved?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        {open ? (
          <ContactFormBody filterOptions={filterOptions} profile={profile} onSaved={onSaved} onClose={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ContactFormBody({
  filterOptions,
  profile,
  onSaved,
  onClose,
}: {
  filterOptions: DirectoryFilterOptions;
  profile?: ContactProfile;
  onSaved?: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const editing = profile != null;

  const [name, setName] = React.useState(profile?.contact.name ?? "");
  const [email, setEmail] = React.useState(profile?.contact.emailAddress ?? "");
  const [title, setTitle] = React.useState(profile?.contact.title ?? "");
  const [organizationId, setOrganizationId] = React.useState(
    profile?.affiliations.find((a) => a.endDate === null)?.organizationId ?? "",
  );
  const [phone, setPhone] = React.useState(profile?.contact.phone ?? "");
  const [location, setLocation] = React.useState(profile?.contact.location ?? "");
  const [avatarToken, setAvatarToken] = React.useState(profile?.contact.avatarToken ?? "brand");
  const [isStarred, setIsStarred] = React.useState(profile?.contact.isStarred ?? false);
  const [selectedTags, setSelectedTags] = React.useState<string[]>(profile?.tags.map((t) => t.id) ?? []);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        name,
        emailAddress: email,
        title,
        phone,
        location,
        avatarToken,
        tagIds: selectedTags,
        ...(organizationId ? { organizationId, affiliationTitle: title } : {}),
      };
      const response = await fetch(editing ? `/api/people/${profile!.contact.id}` : "/api/people", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!data.ok) {
        setError(data.message ?? "The contact couldn't be saved.");
        return;
      }
      if (editing) {
        if (isStarred !== profile!.contact.isStarred) {
          await fetch(`/api/people/${profile!.contact.id}/ops`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ op: "star", value: isStarred }),
          });
        }
        const currentTagIds = new Set(profile!.tags.map((t) => t.id));
        for (const tagId of selectedTags) {
          if (!currentTagIds.has(tagId)) {
            await fetch(`/api/people/${profile!.contact.id}/ops`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ op: "add-tag", tagId }),
            });
          }
        }
        for (const tagId of currentTagIds) {
          if (!selectedTags.includes(tagId)) {
            await fetch(`/api/people/${profile!.contact.id}/ops`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ op: "remove-tag", tagId }),
            });
          }
        }
      } else if (isStarred && data.contactId) {
        await fetch(`/api/people/${data.contactId}/ops`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ op: "star", value: true }),
        });
      }
      toast({ title: editing ? "Contact updated" : "Contact added", variant: "success" });
      onSaved?.();
      router.refresh();
    } catch {
      setError("The request was interrupted. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{editing ? `Edit ${profile!.contact.name}` : "New contact"}</DialogTitle>
        <DialogDescription>
          {editing
            ? "Update this person's details. Their history stays linked through their identities."
            : "Add someone you work with. They'll connect automatically to matching emails and meetings."}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="contact-name" required>
            <Input id="contact-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Sarah Chen" maxLength={120} />
          </Field>
          <Field label="Email" htmlFor="contact-email" required description="Their primary address — identities link history to it.">
            <Input id="contact-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="sarah@company.com" maxLength={320} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Job title" htmlFor="contact-title">
            <Input id="contact-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Director of Operations" maxLength={120} />
          </Field>
          <Field label="Organization" htmlFor="contact-org" description="Creates the affiliation on this contact.">
            <Select value={organizationId || "__none__"} onValueChange={(v) => setOrganizationId(v === "__none__" ? "" : v)}>
              <SelectTrigger id="contact-org">
                {organizationId
                  ? filterOptions.organizations.find((o) => o.id === organizationId)?.name ?? "None"
                  : "None (unaffiliated)"}
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">None (unaffiliated)</SelectItem>
                {filterOptions.organizations.map((org) => (
                  <SelectItem key={org.id} value={org.id}>
                    {org.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone" htmlFor="contact-phone">
            <Input id="contact-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1 555 000 0000" maxLength={40} />
          </Field>
          <Field label="Location" htmlFor="contact-location">
            <Input id="contact-location" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Boston, MA" maxLength={120} />
          </Field>
        </div>

        {filterOptions.tags.length > 0 && (
          <Field label="Tags" htmlFor="contact-tags">
            <div id="contact-tags" className="flex flex-wrap gap-2">
              {filterOptions.tags.map((tag) => (
                <label
                  key={tag.id}
                  className={cn(
                    "flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    selectedTags.includes(tag.id)
                      ? "border-brand-300 bg-brand-50 text-brand-700"
                      : "border-border bg-surface text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Checkbox
                    checked={selectedTags.includes(tag.id)}
                    onCheckedChange={(checked) =>
                      setSelectedTags((ids) => (checked ? [...ids, tag.id] : ids.filter((id) => id !== tag.id)))
                    }
                    aria-label={`Tag ${tag.label}`}
                  />
                  {tag.label}
                </label>
              ))}
            </div>
          </Field>
        )}

        <div className="flex items-center justify-between gap-4">
          <Field label="Avatar color" htmlFor="contact-avatar">
            <div id="contact-avatar" className="flex gap-1.5 pt-1">
              {AVATAR_TOKENS.map((token) => (
                <button
                  key={token}
                  type="button"
                  aria-label={`Avatar color ${token}`}
                  aria-pressed={avatarToken === token}
                  onClick={() => setAvatarToken(token)}
                  className={cn(
                    "size-6 rounded-full border-2 transition-transform",
                    TOKEN_SWATCHES[token],
                    avatarToken === token ? "scale-110 border-foreground" : "border-transparent hover:scale-105",
                  )}
                />
              ))}
            </div>
          </Field>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <Checkbox checked={isStarred} onCheckedChange={(v) => setIsStarred(v === true)} aria-label="Favorite" />
            <Star className="size-3.5" aria-hidden="true" />
            Favorite
          </label>
        </div>

        {error && <p className="text-sm text-danger-600">{error}</p>}
      </div>

      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void submit()} disabled={busy || !name.trim() || !email.trim()}>
          {busy ? "Saving…" : editing ? "Save changes" : "Add contact"}
        </Button>
      </DialogFooter>
    </>
  );
}
