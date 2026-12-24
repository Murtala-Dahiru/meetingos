"use client";

import * as React from "react";
import { ExternalLink } from "lucide-react";
import { saveBookingPolicyAction, setOrganizationLinkAction } from "@/app/(app)/calendar/scheduling/actions";
import { PlainSelect } from "@/components/calendar/event-editor";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { OrganizationBooking } from "@/lib/server/booking/organization";
import { SectionHeader } from "./section-header";
import { useSave } from "./use-save";

/** Rules and links of the organizations this person administers. */
export function OrganizationSection({ organizations, origin }: { organizations: OrganizationBooking[]; origin: string }) {
  return (
    <div className="space-y-12">
      {organizations
        .filter((item) => item.manages)
        .map((item) => (
          <OneOrganization key={`${item.id}:${JSON.stringify(item.policy)}`} item={item} origin={origin} />
        ))}
    </div>
  );
}

const numberOrNull = (value: string) => (value.trim() === "" ? null : Math.round(Number(value)));

function OneOrganization({ item, origin }: { item: OrganizationBooking; origin: string }) {
  const id = React.useId();
  const [form, setForm] = React.useState(item.policy);
  const { save, saving } = useSave();
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));
  const dirty = JSON.stringify(form) !== JSON.stringify(item.policy);
  const wrong = (value: number | null, min: number, max: number) => (value === null || (value >= min && value <= max) ? undefined : `Between ${min} and ${max}.`);
  const noticeError = wrong(form.minimumNoticeHours, 0, 168);
  const advanceError = wrong(form.maximumAdvanceDays, 1, 120);

  return (
    <section aria-labelledby={`${id}-title`}>
      <SectionHeader id={`${id}-title`} title={item.name} description="Rules for booking links that belong to this organization. Members' personal links aren't affected." />
      <form
        className="space-y-5 border-t pt-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!noticeError && !advanceError) void save(() => saveBookingPolicyAction(item.id, form), "Booking rules saved");
        }}
      >
        <Field label="Who can publish links" htmlFor={`${id}-who`} className="max-w-sm">
          <PlainSelect
            value={form.createLinks}
            options={[
              { value: "admins", label: "Owners and admins" },
              { value: "everyone", label: "Every member" },
            ]}
            onChange={(who) => set({ createLinks: who === "everyone" ? "everyone" : "admins" })}
          />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Shortest notice, hours" htmlFor={`${id}-notice`} error={noticeError}>
            <Input type="number" min={0} max={168} value={form.minimumNoticeHours ?? ""} placeholder="Each link decides" onChange={(event) => set({ minimumNoticeHours: numberOrNull(event.target.value) })} />
          </Field>
          <Field label="How far ahead, days" htmlFor={`${id}-advance`} error={advanceError}>
            <Input type="number" min={1} max={120} value={form.maximumAdvanceDays ?? ""} placeholder="Each link decides" onChange={(event) => set({ maximumAdvanceDays: numberOrNull(event.target.value) })} />
          </Field>
        </div>
        <label className="flex items-center justify-between gap-4 text-body" htmlFor={`${id}-waiting`}>
          <span>
            Always use the waiting room
            <span className="block text-caption text-muted-foreground">Guests of new bookings wait until somebody lets them in.</span>
          </span>
          <Switch id={`${id}-waiting`} checked={form.requireWaitingRoom} onCheckedChange={(requireWaitingRoom) => set({ requireWaitingRoom })} />
        </label>
        <Button type="submit" loading={saving} disabled={!dirty}>
          Save rules
        </Button>
      </form>

      <h3 className="mb-3 mt-8 text-body font-semibold">Links of {item.name}</h3>
      {item.links.length === 0 ? (
        <p className="border-y py-6 text-body text-muted-foreground">None yet. Create one under Booking links and choose {item.name} as its owner.</p>
      ) : (
        <ul className="divide-y border-y">
          {item.links.map((link) => (
            <li key={link.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
              <div className="min-w-0 flex-1 basis-56">
                <p className="flex items-center gap-2 text-body font-semibold">
                  <span className="truncate">{link.name}</span>
                  {link.hostLeft ? <Badge variant="warning">Host left</Badge> : link.status === "paused" ? <Badge>Paused</Badge> : link.status === "expired" ? <Badge variant="warning">Expired</Badge> : null}
                </p>
                <p className="truncate text-body text-muted-foreground">
                  Hosted by {link.hostName}, {link.upcoming === 0 ? "no upcoming bookings" : `${link.upcoming} upcoming`}
                </p>
              </div>
              {link.status === "live" && !link.hostLeft ? (
                <a href={`${origin}${link.path}`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "ghost", size: "sm" })}>
                  <ExternalLink aria-hidden="true" /> Open
                </a>
              ) : null}
              {link.status === "expired" ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  aria-label={`${link.status === "live" ? "Pause" : "Resume"} ${link.name}`}
                  onClick={() => void save(() => setOrganizationLinkAction(link.id, link.status !== "live"), link.status === "live" ? "Paused. Existing bookings stay." : "People can book this again")}
                >
                  {link.status === "live" ? "Pause" : "Resume"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
