import { Brain, CalendarDays, ChevronRight, Inbox, RefreshCw, Video } from "lucide-react";
import { SectionHeading, SectionShell } from "@/components/marketing/section";

const flow = [
  {
    icon: Inbox,
    label: "Communicate",
    description: "Email and chat conversations land in one Universal Inbox.",
  },
  {
    icon: CalendarDays,
    label: "Schedule",
    description: "Time is negotiated once, with context attached to every invite.",
  },
  {
    icon: Video,
    label: "Meet",
    description: "Native video with agenda, notes, and transcript beside the stage.",
  },
  {
    icon: Brain,
    label: "Remember",
    description: "Recaps, action items, and decisions flow into working memory.",
  },
];

export function UnifiedSection() {
  return (
    <SectionShell>
      <SectionHeading
        eyebrow="The MeetingOS way"
        title="Communication, scheduling, meetings, and AI — one system, not four subscriptions"
        description="MeetingOS connects the four things professionals actually do all day. Each module is useful alone; together, they compound."
      />

      <div className="mt-14 grid gap-4 lg:grid-cols-4">
        {flow.map((step, index) => (
          <div key={step.label} className="relative">
            <div className="h-full rounded-xl border bg-background p-5 shadow-xs">
              <span className="flex size-9 items-center justify-center rounded-lg border bg-brand-50 text-brand-600">
                <step.icon className="size-4.5" aria-hidden="true" />
              </span>
              <p className="mt-4 text-sm font-semibold text-foreground">{step.label}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {step.description}
              </p>
            </div>
            {index < flow.length - 1 ? (
              <ChevronRight
                className="absolute -right-3.5 top-1/2 z-10 hidden size-4 -translate-y-1/2 text-border-strong lg:block"
                aria-hidden="true"
              />
            ) : null}
          </div>
        ))}
      </div>

      <div className="mx-auto mt-6 flex max-w-2xl items-center justify-center gap-3 rounded-xl border border-dashed bg-surface/60 px-5 py-4 text-center">
        <RefreshCw className="size-4 shrink-0 text-brand-600" aria-hidden="true" />
        <p className="text-sm leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">Conversation Continuity:</span> what you
          learn in every interaction is carried into the next one — the loop never resets.
        </p>
      </div>
    </SectionShell>
  );
}
