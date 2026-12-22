import Link from "next/link";
import { ArrowRight, Building2, MessagesSquare } from "lucide-react";
import { SectionHeading, SectionShell } from "@/components/marketing/section";
import { modules } from "@/lib/config";
import { routes } from "@/lib/routes";

const contextualModules = [
  {
    name: "Meeting Workspace",
    tagline: "The contextual command center inside every meeting — stage, chat, notes, and people.",
    href: routes.app.meetingWorkspace("preview"),
    icon: MessagesSquare,
  },
  {
    name: "Organization & Settings",
    tagline: "Workspace controls, members, roles, integrations, and security in one place.",
    href: routes.settings.root,
    icon: Building2,
  },
];

export function CapabilitiesSection() {
  return (
    <SectionShell id="product" tone="muted">
      <SectionHeading
        eyebrow="Capabilities"
        title="Eight modules. One product."
        description="Every module below is a real route in this preview — each opens to its designed workspace shell, ready for the module logic that follows."
      />

      <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {[...modules, ...contextualModules.map((m) => ({
          name: m.name,
          fullName: m.name,
          tagline: m.tagline,
          href: m.href,
          icon: m.icon,
        }))].map((module) => (
          <Link
            key={module.name}
            href={module.href}
            className="group flex h-full flex-col rounded-xl border bg-background p-5 shadow-xs transition-[box-shadow,border-color] duration-200 hover:border-brand-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
          >
            <span className="flex size-9 items-center justify-center rounded-lg border bg-surface text-muted-foreground transition-colors duration-200 group-hover:border-brand-100 group-hover:bg-brand-50 group-hover:text-brand-600">
              <module.icon className="size-4.5" aria-hidden="true" />
            </span>
            <p className="mt-4 text-sm font-semibold text-foreground">{module.name}</p>
            <p className="mt-1.5 flex-1 text-sm leading-relaxed text-muted-foreground">
              {module.tagline}
            </p>
            <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-brand-600">
              Open module
              <ArrowRight
                className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </span>
          </Link>
        ))}
      </div>
    </SectionShell>
  );
}
