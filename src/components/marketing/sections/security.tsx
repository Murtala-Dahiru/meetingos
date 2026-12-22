import { Database, EyeOff, FileSearch, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { SectionHeading, SectionShell } from "@/components/marketing/section";

const principles = [
  {
    icon: Lock,
    title: "Encrypted in transit",
    body: "All traffic travels over TLS. Encryption at rest applies to every backend service as it comes online.",
  },
  {
    icon: Database,
    title: "Isolated by organization",
    body: "Your workspace's data stays in your workspace. Nothing crosses organizations, ever.",
  },
  {
    icon: ShieldCheck,
    title: "Least privilege",
    body: "Role-based access means members see only what their workspace — and their role — grants.",
  },
  {
    icon: EyeOff,
    title: "Not training data",
    body: "Your conversations, meetings, and notes are never used to train our models. That's a product commitment, not a setting.",
  },
  {
    icon: KeyRound,
    title: "Your account, your keys",
    body: "Two-factor authentication and single sign-on are on the security roadmap as the backend ships.",
  },
  {
    icon: FileSearch,
    title: "Auditable by design",
    body: "Independent security assessments are planned. We'll publish results here as they happen — no claims before evidence.",
  },
];

export function SecuritySection() {
  return (
    <SectionShell id="security" tone="muted">
      <SectionHeading
        eyebrow="Security & privacy"
        title="Designed in from the first line of code"
        description="MeetingOS is being built with a security posture we're comfortable publishing before launch — principles first, certifications when they're earned."
      />
      <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {principles.map((principle) => (
          <div
            key={principle.title}
            className="rounded-xl border bg-background p-5 shadow-xs transition-shadow duration-200 hover:shadow-md"
          >
            <span className="flex size-9 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
              <principle.icon className="size-4.5" aria-hidden="true" />
            </span>
            <p className="mt-4 text-sm font-semibold text-foreground">{principle.title}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {principle.body}
            </p>
          </div>
        ))}
      </div>
    </SectionShell>
  );
}
