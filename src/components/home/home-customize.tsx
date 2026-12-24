"use client";

import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useHome } from "@/components/home/use-home";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SegmentedControl } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { useAccount } from "@/lib/account-context";
import { HOME_SECTIONS, usePreferences, type HomeSectionId } from "@/lib/preferences";

/** Which sections Home shows and in what order. Kept with the account; Settings has the same controls. */
export function HomeCustomize({ onClose }: { onClose: () => void }) {
  const { clock } = useHome();
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Customize Home</DialogTitle>
          <DialogDescription>For your account, on every device. What needs you, your next meeting and today’s schedule always show.</DialogDescription>
        </DialogHeader>
        <HomeLayoutControls />
        <p className="text-caption text-muted-foreground">
          Times are shown for {clock.timeZone.replaceAll("_", " ")}.{" "}
          <Link href="/settings/region#time-zone" className="font-medium text-brand-700 underline-offset-4 hover:underline">
            Change the time zone
          </Link>
        </p>
      </DialogContent>
    </Dialog>
  );
}

export function HomeLayoutControls() {
  const { preferences, updateHomeLayout } = usePreferences();
  const personal = useAccount()?.activeOrganization.personal ?? true;
  const layout = preferences.homeLayout;
  const sections = layout.order
    .map((id) => HOME_SECTIONS.find((section) => section.id === id)!)
    .filter((section) => !(personal && section.id === "organization"))
    .sort((a, b) => AREAS.indexOf(a.area) - AREAS.indexOf(b.area));

  const swap = (a: HomeSectionId, b: HomeSectionId) => updateHomeLayout({ order: layout.order.map((id) => (id === a ? b : id === b ? a : id)) });

  return (
    <>
        <ul className="divide-y border-y">
          {sections.map((section, index) => {
            const above = sections[index - 1]?.area === section.area ? sections[index - 1] : undefined;
            const below = sections[index + 1]?.area === section.area ? sections[index + 1] : undefined;
            return (
              <li key={section.id} className="flex min-h-11 items-center gap-1">
                <label htmlFor={`home-${section.id}`} className="flex-1 cursor-pointer py-2 text-body font-medium text-foreground">
                  {section.label}
                </label>
                {above || below ? (
                  <>
                    <Button variant="ghost" size="icon-sm" className="max-sm:size-11" disabled={!above} aria-label={`Move ${section.label} up`} onClick={() => above && swap(section.id, above.id)}>
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="icon-sm" className="max-sm:size-11" disabled={!below} aria-label={`Move ${section.label} down`} onClick={() => below && swap(section.id, below.id)}>
                      <ArrowDown aria-hidden="true" />
                    </Button>
                  </>
                ) : null}
                <Switch
                  id={`home-${section.id}`}
                  className="ml-2"
                  checked={!layout.hidden.includes(section.id)}
                  onCheckedChange={(on) => updateHomeLayout({ hidden: on ? layout.hidden.filter((id) => id !== section.id) : [...layout.hidden, section.id] })}
                />
              </li>
            );
          })}
        </ul>
        <div className="space-y-3">
          <Choice label="Needs you opens with">
            <SegmentedControl
              className="max-sm:[&_span]:py-3.5"
              size="sm"
              aria-label="Needs you opens with"
              options={[
                { value: "now", label: "What presses now" },
                { value: "open", label: "All open" },
              ]}
              value={layout.needsYou}
              onValueChange={(needsYou) => updateHomeLayout({ needsYou })}
            />
          </Choice>
          <Choice label="Spacing">
            <SegmentedControl
              className="max-sm:[&_span]:py-3.5"
              size="sm"
              aria-label="Spacing"
              options={[
                { value: "comfortable", label: "Comfortable" },
                { value: "compact", label: "Compact" },
              ]}
              value={layout.density}
              onValueChange={(density) => updateHomeLayout({ density })}
            />
          </Choice>
          <Choice label="Start in">
            <SegmentedControl
              className="max-sm:[&_span]:py-3.5"
              size="sm"
              aria-label="Start in"
              options={[
                { value: "overview", label: "Overview" },
                { value: "focus", label: "Focus" },
              ]}
              value={layout.defaultView}
              onValueChange={(defaultView) => updateHomeLayout({ defaultView })}
            />
          </Choice>
        </div>
    </>
  );
}

const AREAS = ["top", "side", "below"];

function Choice({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-body font-medium text-foreground">{label}</span>
      {children}
    </div>
  );
}
