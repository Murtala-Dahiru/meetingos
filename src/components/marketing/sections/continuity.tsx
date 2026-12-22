import { ClipboardList, ListChecks, Video } from "lucide-react";
import { SectionHeading, SectionShell } from "@/components/marketing/section";

const phases = [
  {
    step: "01",
    icon: ClipboardList,
    title: "Before — walk in prepared",
    body: "Past recaps, open threads, and who's who assemble themselves before the meeting starts. No one asks “where did we leave off?”",
  },
  {
    step: "02",
    icon: Video,
    title: "During — stay in the conversation",
    body: "Agenda, shared notes, and transcript dock beside the meeting stage, so nothing important depends on someone's typing speed.",
  },
  {
    step: "03",
    icon: ListChecks,
    title: "After — follow through by default",
    body: "Recaps, action items, and next steps flow into Memory and the Universal Inbox — and follow you into everything that comes next.",
  },
];

export function ContinuitySection() {
  return (
    <SectionShell id="continuity" tone="muted">
      <SectionHeading
        eyebrow="Conversation Continuity"
        title="Every interaction makes the next one smarter"
        description="Continuity is the idea MeetingOS is built around: context isn't filed away after a conversation — it compounds."
      />
      <div className="mt-14 grid gap-5 md:grid-cols-3">
        {phases.map((phase) => (
          <div key={phase.step} className="rounded-xl border bg-background p-6 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="flex size-9 items-center justify-center rounded-lg border bg-brand-50 text-brand-600">
                <phase.icon className="size-4.5" aria-hidden="true" />
              </span>
              <span className="text-display-sm font-semibold tracking-tight text-border-strong">
                {phase.step}
              </span>
            </div>
            <p className="mt-4 text-sm font-semibold text-foreground">{phase.title}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{phase.body}</p>
          </div>
        ))}
      </div>
      <p className="mx-auto mt-8 max-w-xl text-center text-sm text-subtle-foreground">
        …and what comes next feeds the next beginning. The loop never resets.
      </p>
    </SectionShell>
  );
}
