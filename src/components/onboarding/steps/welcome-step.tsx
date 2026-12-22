import { Blocks, Building2, SlidersHorizontal, User } from "lucide-react";
import type { StepProps } from "../onboarding-wizard";

const upcoming = [
  { icon: User, label: "Set up your personal profile" },
  { icon: Building2, label: "Create or join an organization" },
  { icon: SlidersHorizontal, label: "Choose your workspace preferences" },
  { icon: Blocks, label: "Optionally connect the tools you already use" },
];

export function WelcomeStep(_: StepProps) {
  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight text-foreground">
        Welcome to MeetingOS
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        A few quick questions — under two minutes — and your workspace is ready. Everything you
        choose here can be changed later in Settings.
      </p>
      <ul className="mt-7 space-y-3.5">
        {upcoming.map((item) => (
          <li key={item.label} className="flex items-center gap-3">
            <span className="flex size-8 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
              <item.icon className="size-4" aria-hidden="true" />
            </span>
            <span className="text-sm text-foreground">{item.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
