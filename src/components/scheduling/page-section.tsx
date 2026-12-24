"use client";

import * as React from "react";
import { ExternalLink, Link2 } from "lucide-react";
import { saveBookingPageAction } from "@/app/(app)/settings/scheduling/actions";
import { Avatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { SectionHeader } from "./section-header";
import type { SchedulingData } from "./types";
import { useSave } from "./use-save";

export function PageSection({ data }: { data: SchedulingData }) {
  const id = React.useId();
  const [form, setForm] = React.useState(data.bookingPage);
  const { save, saving } = useSave();
  const { toast } = useToast();
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));
  const dirty = JSON.stringify(form) !== JSON.stringify(data.bookingPage);
  const link = `${data.origin}/book/${data.bookingPage.bookingSlug}`;
  const live = data.types.some((type) => type.status === "live" && type.visibility === "public");

  return (
    <section aria-labelledby="page-title">
      <SectionHeader
        id="page-title"
        title="Booking page"
        description={live ? "Lists your public booking links in one place." : "None of your booking links is public and active, so this page is empty."}
        action={
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  toast({ title: "Link copied", variant: "success" });
                } catch {
                  toast({ title: "Copy this link", description: link });
                }
              }}
            >
              <Link2 aria-hidden="true" /> <span className="max-sm:sr-only">Copy link</span>
            </Button>
            <a href={`/book/${data.bookingPage.bookingSlug}`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
              <ExternalLink aria-hidden="true" /> <span className="max-sm:sr-only">Open</span>
            </a>
          </div>
        }
      />
      <form
        className="space-y-5 border-t pt-5"
        onSubmit={(event) => {
          event.preventDefault();
          void save(() => saveBookingPageAction(form), "Booking page saved");
        }}
      >
        <Field label="Address" htmlFor={`${id}-slug`} description={form.bookingSlug === data.bookingPage.bookingSlug ? `${data.origin}/book/${form.bookingSlug}` : "Links you already shared will stop working."} required>
          <Input value={form.bookingSlug} minLength={2} maxLength={40} required onChange={(event) => set({ bookingSlug: event.target.value.toLowerCase() })} />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Heading" htmlFor={`${id}-heading`} required>
            <Input value={form.bookingHeading} maxLength={120} required onChange={(event) => set({ bookingHeading: event.target.value })} />
          </Field>
          <Field label="Your title" htmlFor={`${id}-title`} optional>
            <Input value={form.bookingTitle} maxLength={120} placeholder="Head of Partnerships" onChange={(event) => set({ bookingTitle: event.target.value })} />
          </Field>
        </div>
        <Field label="About you" htmlFor={`${id}-bio`} optional>
          <Textarea value={form.bookingBio} maxLength={600} onChange={(event) => set({ bookingBio: event.target.value })} />
        </Field>
        <div className="flex items-center gap-4">
          <Avatar
            name={data.userName}
            src={form.bookingUsePhoto && data.photo ? data.photo : /^https:\/\/\S+$/.test(form.bookingAvatarUrl) ? form.bookingAvatarUrl : undefined}
            size="xl"
          />
          {data.photo ? (
            <label className="flex flex-1 items-center justify-between gap-4 text-body" htmlFor={`${id}-photo`}>
              <span>
                Show my profile picture
                <span className="block text-caption text-muted-foreground">Anyone with your booking link can see it.</span>
              </span>
              <Switch id={`${id}-photo`} checked={form.bookingUsePhoto} onCheckedChange={(bookingUsePhoto) => set({ bookingUsePhoto })} />
            </label>
          ) : null}
          {form.bookingUsePhoto && data.photo ? null : (
            <Field label="Picture address" htmlFor={`${id}-picture`} className="flex-1" optional>
              <Input type="url" value={form.bookingAvatarUrl} maxLength={500} placeholder="https://" onChange={(event) => set({ bookingAvatarUrl: event.target.value.trim() })} />
            </Field>
          )}
        </div>
        {data.organizationName ? (
          <label className="flex items-center justify-between gap-4 text-body" htmlFor={`${id}-org`}>
            <span>
              Show my organization <span className="text-muted-foreground">({data.organizationName})</span>
            </span>
            <Switch id={`${id}-org`} checked={form.showOrganization} onCheckedChange={(showOrganization) => set({ showOrganization })} />
          </label>
        ) : null}
        <Button type="submit" loading={saving} disabled={!dirty}>
          Save page
        </Button>
      </form>
    </section>
  );
}
