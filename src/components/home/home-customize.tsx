"use client";

import { ArrowDown, ArrowUp, Eye, EyeOff, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { HOME_SECTIONS, usePreferences, type HomeSectionId, type PriorityFilter } from "@/lib/preferences";
import { cn } from "@/lib/utils";

/**
 * Home customization — section order, visibility, and defaults. Device-level
 * preferences (localStorage): instant, private, no setup required. Timezone
 * and briefing-style live in their canonical settings (scheduling / AI).
 */

const FILTERS: { id: PriorityFilter; label: string }[] = [
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "upcoming", label: "Upcoming" },
  { id: "waiting", label: "Waiting" },
  { id: "completed", label: "Completed" },
];

export function HomeCustomize({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { preferences, updateHomeLayout } = usePreferences();
  const layout = preferences.homeLayout;

  const move = (id: HomeSectionId, direction: -1 | 1) => {
    const order = [...layout.order];
    const index = order.indexOf(id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target]!, order[index]!];
    updateHomeLayout({ order });
  };

  const toggle = (id: HomeSectionId) => {
    const hidden = layout.hidden.includes(id)
      ? layout.hidden.filter((section) => section !== id)
      : [...layout.hidden, id];
    updateHomeLayout({ hidden });
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => onOpenChange(true)} className="gap-1.5">
        <Settings2 className="size-3.5" aria-hidden="true" />
        Customize
      </Button>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Customize Home</DialogTitle>
            <DialogDescription>
              Arrange this device&apos;s Home layout. Your timezone and briefing style live in Settings.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-subtle-foreground">Sections</p>
              <ul className="space-y-1.5">
                {layout.order.map((id, index) => {
                  const section = HOME_SECTIONS.find((s) => s.id === id);
                  if (!section) return null;
                  const hidden = layout.hidden.includes(id);
                  return (
                    <li
                      key={id}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-lg border px-3 py-2",
                        hidden && "opacity-60",
                      )}
                    >
                      <span className="text-sm font-medium text-foreground">{section.label}</span>
                      <span className="flex items-center gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move ${section.label} up`}
                          disabled={index === 0}
                          onClick={() => move(id, -1)}
                        >
                          <ArrowUp className="size-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move ${section.label} down`}
                          disabled={index === layout.order.length - 1}
                          onClick={() => move(id, 1)}
                        >
                          <ArrowDown className="size-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={hidden ? `Show ${section.label}` : `Hide ${section.label}`}
                          onClick={() => toggle(id)}
                        >
                          {hidden ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}
                        </Button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-subtle-foreground">Default priorities tab</p>
              <div className="flex flex-wrap gap-1.5">
                {FILTERS.map((filter) => (
                  <button
                    key={filter.id}
                    type="button"
                    onClick={() => updateHomeLayout({ defaultPriorityFilter: filter.id })}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                      layout.defaultPriorityFilter === filter.id
                        ? "border-brand-300 bg-brand-50 text-brand-700"
                        : "text-muted-foreground hover:bg-surface",
                    )}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-subtle-foreground">Default view</p>
              <div className="flex gap-1.5">
                {(["overview", "focus"] as const).map((view) => (
                  <button
                    key={view}
                    type="button"
                    onClick={() => updateHomeLayout({ defaultView: view })}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-[13px] font-medium capitalize transition-colors",
                      layout.defaultView === view
                        ? "border-brand-300 bg-brand-50 text-brand-700"
                        : "text-muted-foreground hover:bg-surface",
                    )}
                  >
                    {view}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-subtle-foreground">
                Focus opens on your first actionable priority of the day.
              </p>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
