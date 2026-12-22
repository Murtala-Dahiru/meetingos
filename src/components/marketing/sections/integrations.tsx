import { Blocks } from "lucide-react";
import { SectionHeading, SectionShell } from "@/components/marketing/section";
import { Badge } from "@/components/ui/badge";
import { integrations } from "@/lib/config";

export function IntegrationsSection() {
  return (
    <SectionShell id="integrations">
      <SectionHeading
        eyebrow="Integrations"
        title="Connections to the tools you already use"
        description="Every integration below is planned — none are live yet. Native video meetings, scheduling, and memory are first-party features and don't need any of them."
      />

      <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* First-party card first, clearly distinct */}
        <div className="rounded-xl border border-brand-200 bg-brand-50/50 p-5">
          <span className="flex size-9 items-center justify-center rounded-lg border border-brand-200 bg-background text-brand-600">
            <Blocks className="size-4.5" aria-hidden="true" />
          </span>
          <p className="mt-4 text-sm font-semibold text-foreground">MeetingOS native</p>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            Video meetings, scheduling, and AI memory are built in — no connection required.
          </p>
          <div className="mt-4">
            <Badge variant="brand">First-party</Badge>
          </div>
        </div>

        {integrations.map((integration) => (
          <div
            key={integration.id}
            className="rounded-xl border bg-background p-5 shadow-xs transition-shadow duration-200 hover:shadow-md"
          >
            <span className="flex size-9 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
              <integration.icon className="size-4.5" aria-hidden="true" />
            </span>
            <p className="mt-4 text-sm font-semibold text-foreground">{integration.name}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {integration.description}
            </p>
            <div className="mt-4 flex items-center gap-2">
              <Badge variant="warning">Planned</Badge>
              <span className="text-xs text-subtle-foreground">{integration.category}</span>
            </div>
          </div>
        ))}
      </div>

      <p className="mx-auto mt-8 max-w-2xl text-center text-sm leading-relaxed text-subtle-foreground">
        No third-party integrations are active in this preview. Connections launch progressively
        after the core modules ship, and every one of them will be opt-in and revocable from
        Settings.
      </p>
    </SectionShell>
  );
}
