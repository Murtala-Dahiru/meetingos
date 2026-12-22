import { Clock, Layers, Users, Video } from "lucide-react";
import { SectionHeading, SectionShell } from "@/components/marketing/section";

const pains = [
  {
    icon: Layers,
    title: "One topic, five tools",
    body: "It starts in email, moves to chat, gets a calendar invite, happens over video, and dies in a document nobody rereads.",
  },
  {
    icon: Video,
    title: "Meetings without memory",
    body: "Decisions and commitments evaporate when the call ends. The next meeting starts from zero, again.",
  },
  {
    icon: Clock,
    title: "Scheduling by ping-pong",
    body: "Finding time becomes a thread of back-and-forth messages that costs more attention than the meeting itself.",
  },
  {
    icon: Users,
    title: "Relationships as rows",
    body: "The people you work with become names in a contact list — stripped of history, context, and the next step.",
  },
];

export function ProblemSection() {
  return (
    <SectionShell tone="muted">
      <SectionHeading
        eyebrow="The problem"
        title="Professional communication has become professional noise"
        description="The average team's day is spread across disconnected tools that don't talk to each other — and the cost shows up in every meeting, reply, and follow-up."
      />
      <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {pains.map((pain) => (
          <div
            key={pain.title}
            className="rounded-xl border bg-background p-5 shadow-xs transition-shadow duration-200 hover:shadow-md"
          >
            <span className="flex size-9 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
              <pain.icon className="size-4.5" aria-hidden="true" />
            </span>
            <p className="mt-4 text-sm font-semibold text-foreground">{pain.title}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{pain.body}</p>
          </div>
        ))}
      </div>
    </SectionShell>
  );
}
