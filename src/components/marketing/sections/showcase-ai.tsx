import Link from "next/link";
import { ArrowRight, Check, CheckCircle2, Circle, Search, Sparkles } from "lucide-react";
import { SectionShell } from "@/components/marketing/section";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { routes } from "@/lib/routes";

const bullets = [
  "Every meeting distilled into recap, action items, and decisions",
  "Commitments tracked until they're done — by whom, for whom",
  "Relationship context for every person you meet with",
  "Searchable across everything that has ever been discussed"
];

function MemoryPreview() {
  return (
    <div className="rounded-2xl border bg-surface p-2 shadow-xl">
      <div className="overflow-hidden rounded-xl border bg-background text-left" aria-hidden="true">
        <div className="flex items-center gap-2.5 border-b px-4 py-3">
          <span className="flex flex-1 items-center gap-2 rounded-lg border bg-surface px-2.5 py-1.5 text-2xs text-subtle-foreground">
            <Search className="size-3" aria-hidden="true" />
            Search memory…
          </span>
          <Badge variant="brand" size="sm" className="shrink-0">
            Preview
          </Badge>
        </div>

        <div className="p-4">
          <div className="rounded-xl border p-4 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-semibold text-foreground">Q1 roadmap review</p>
              <span className="text-2xs text-subtle-foreground">Yesterday · 45 min · 6 attendees</span>
            </div>

            <p className="mt-3 text-2xs leading-relaxed text-muted-foreground">
              The team aligned on a phased rollout for the workspace shell, deferred the pricing
              page to next week, and asked for a shorter onboarding flow before external sharing.
            </p>

            <div className="mt-4">
              <p className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-subtle-foreground">
                <Sparkles className="size-3 text-brand-500" aria-hidden="true" />
                Action items
              </p>
              <div className="mt-2 space-y-1.5">
                <span className="flex items-start gap-2 text-2xs text-foreground/75 line-through">
                  <CheckCircle2 className="mt-px size-3 shrink-0 text-success-600" aria-hidden="true" />
                  Maya — share the revised rollout timeline
                </span>
                <span className="flex items-start gap-2 text-2xs text-foreground">
                  <Circle className="mt-px size-3 shrink-0 text-border-strong" aria-hidden="true" />
                  Jordan — draft the shorter onboarding flow
                </span>
                <span className="flex items-start gap-2 text-2xs text-foreground">
                  <Circle className="mt-px size-3 shrink-0 text-border-strong" aria-hidden="true" />
                  Priya — confirm scope with the Acme team
                </span>
              </div>
            </div>

            <div className="mt-4 flex items-center gap-2.5 rounded-lg border border-brand-100 bg-brand-50/50 px-3 py-2.5">
              <Avatar name="Priya Nair" size="xs" />
              <p className="min-w-0 flex-1 truncate text-2xs text-foreground">
                Suggested follow-up — send the timeline to Priya
              </p>
              <span className="shrink-0 rounded-md bg-brand-600 px-2 py-1 text-[10px] font-semibold text-white">
                Review
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function MemoryShowcase() {
  return (
    <SectionShell id="memory">
      <div className="grid items-center gap-12 lg:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-brand-600">
            AI Intelligence & Memory
          </p>
          <h2 className="mt-3 text-display-sm font-semibold tracking-tight text-foreground sm:text-display-md">
            A memory that works between your meetings
          </h2>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            MeetingOS remembers what matters — recaps, decisions, commitments, and the people
            behind them — and brings the right context to your next interaction, automatically.
          </p>
          <ul className="mt-6 space-y-3">
            {bullets.map((bullet) => (
              <li key={bullet} className="flex items-start gap-2.5">
                <span className="mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                  <Check className="size-3" strokeWidth={3} aria-hidden="true" />
                </span>
                <span className="text-sm leading-relaxed text-foreground">{bullet}</span>
              </li>
            ))}
          </ul>
          <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-success-200 bg-success-50 px-3 py-1.5 text-xs font-medium text-success-700">
            Your conversations never train our models
          </div>
          <div>
            <Link
              href={routes.app.memory}
              className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 transition-colors hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:rounded-md"
            >
              Explore Memory
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
        <MemoryPreview />
      </div>
    </SectionShell>
  );
}
