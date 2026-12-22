"use client";

import * as React from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Link2, Sparkles } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { addMonths, formatMonthYear, getMonthMatrix, getWeekdayLabels } from "@/lib/date";
import { usePreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";

const upcomingFeatures = [
  {
    icon: Sparkles,
    title: "Smart scheduling",
    body: "Times negotiated once — with your context and relationships in mind.",
  },
  {
    icon: Link2,
    title: "Availability sharing",
    body: "Share a link, let people book the slot that works for both sides.",
  },
  {
    icon: Clock,
    title: "Meeting preparation",
    body: "Agenda, past recaps, and who's who attached to every event.",
  },
];

export function CalendarView() {
  const { toast } = useToast();
  const { preferences } = usePreferences();
  const [cursor, setCursor] = React.useState<Date | null>(null);

  // Render the real month on the client so server/client markup always agree.
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the current month after mount (SSR-safe)
    setCursor(new Date());
  }, []);

  const weekStartsOn = preferences.weekStart === "sunday" ? 0 : 1;
  const weekdayLabels = getWeekdayLabels(weekStartsOn);
  const cells = cursor
    ? getMonthMatrix(cursor.getFullYear(), cursor.getMonth(), weekStartsOn)
    : null;

  function handleNewEvent() {
    toast({
      title: "Event creation arrives with the Calendar module",
      description: "The month view you're seeing is the designed shell for what's next.",
      variant: "info",
    });
  }

  return (
    <PageContainer>
      <PageHeader
        title="Calendar & Scheduling"
        description="One calendar for every commitment — yours, your team's, and the ones you're negotiating."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCursor(new Date())}
              disabled={!cursor}
            >
              Today
            </Button>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Previous month"
                disabled={!cursor}
                onClick={() => cursor && setCursor(addMonths(cursor, -1))}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Next month"
                disabled={!cursor}
                onClick={() => cursor && setCursor(addMonths(cursor, 1))}
              >
                <ChevronRight />
              </Button>
            </div>
            <p
              className="min-w-32 text-right text-sm font-medium text-foreground"
              aria-live="polite"
            >
              {cursor ? formatMonthYear(cursor) : ""}
            </p>
            <Button size="sm" onClick={handleNewEvent}>
              New event
            </Button>
          </>
        }
      />

      <div className="mt-8">
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {weekdayLabels.map((label) => (
            <div
              key={label}
              className="pb-1 text-center text-xs font-semibold uppercase tracking-wider text-subtle-foreground"
            >
              <span aria-hidden="true">{label}</span>
            </div>
          ))}
          {cells
            ? cells.map((cell) => (
                <div
                  key={cell.date.toISOString()}
                  className={cn(
                    "min-h-20 rounded-lg border p-1.5 sm:min-h-28 sm:p-2",
                    cell.inMonth ? "bg-background" : "bg-surface/40",
                    cell.isToday && "border-brand-400 bg-brand-50/50",
                  )}
                >
                  <span
                    className={cn(
                      "inline-flex size-6 items-center justify-center rounded-md text-xs font-medium",
                      cell.isToday
                        ? "bg-brand-600 font-semibold text-white"
                        : cell.inMonth
                          ? "text-foreground"
                          : "text-subtle-foreground/50",
                    )}
                  >
                    {cell.date.getDate()}
                  </span>
                </div>
              ))
            : Array.from({ length: 42 }).map((_, index) => (
                <Skeleton key={index} className="min-h-20 rounded-lg sm:min-h-28" />
              ))}
        </div>
        <p className="mt-3 text-xs text-subtle-foreground">
          Events, invitations, and availability appear as the Calendar module comes online.
        </p>
      </div>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle>What&apos;s coming to Calendar</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-5 sm:grid-cols-3">
            {upcomingFeatures.map((feature) => (
              <div key={feature.title}>
                <span className="flex size-9 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
                  <feature.icon className="size-4.5" aria-hidden="true" />
                </span>
                <p className="mt-3 text-sm font-medium text-foreground">{feature.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {feature.body}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-6 flex items-center gap-2 border-t pt-5 text-xs text-subtle-foreground">
            <CalendarDays className="size-3.5" aria-hidden="true" />
            This preview respects your week-start preference from onboarding and Settings.
          </p>
        </CardContent>
      </Card>
    </PageContainer>
  );
}
