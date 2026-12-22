import { SectionHeading, SectionShell } from "@/components/marketing/section";

const steps = [
  {
    step: "01",
    title: "Create your workspace",
    body: "Set up a personal workspace or an organization for your team, then invite the people you meet with most.",
  },
  {
    step: "02",
    title: "Bring your conversations",
    body: "Connect Gmail, Outlook, and Slack when integrations open — until then, native meetings and scheduling work on their own.",
  },
  {
    step: "03",
    title: "Meet with context",
    body: "Run native video meetings with agenda, notes, and transcript docked beside the stage — no plugin shuffle.",
  },
  {
    step: "04",
    title: "Let memory work",
    body: "Recaps, action items, and follow-ups surface before your next interaction, so nothing gets re-explained.",
  },
];

export function HowItWorksSection() {
  return (
    <SectionShell id="how-it-works">
      <SectionHeading
        eyebrow="How it works"
        title="From first login to full memory in four steps"
        description="MeetingOS grows with you — useful from the first meeting, better with every conversation after it."
      />
      <ol className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((step) => (
          <li key={step.step} className="rounded-xl border bg-background p-5 shadow-xs">
            <span className="inline-flex size-8 items-center justify-center rounded-full border border-brand-100 bg-brand-50 text-xs font-semibold text-brand-700">
              {step.step}
            </span>
            <p className="mt-4 text-sm font-semibold text-foreground">{step.title}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
          </li>
        ))}
      </ol>
    </SectionShell>
  );
}
