import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageContainer } from "@/components/app/page-header";
import { settingsSections } from "@/lib/config";

export const metadata: Metadata = {
  title: "Settings",
};

/** Settings overview — quick access to every section. */
export default function SettingsPage() {
  return (
    <PageContainer>
      <div className="grid gap-4 sm:grid-cols-2">
        {settingsSections.map((section) => (
          <Link
            key={section.id}
            href={section.href}
            className="group rounded-xl border bg-background p-5 shadow-xs transition-[border-color,box-shadow] duration-200 hover:border-brand-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="flex size-9 items-center justify-center rounded-lg border bg-surface text-muted-foreground transition-colors group-hover:border-brand-100 group-hover:bg-brand-50 group-hover:text-brand-600">
                <section.icon className="size-4.5" aria-hidden="true" />
              </span>
              <ArrowRight
                className="mt-1 size-4 text-subtle-foreground transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-brand-600"
                aria-hidden="true"
              />
            </div>
            <p className="mt-4 text-sm font-semibold text-foreground">{section.name}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              {section.description}
            </p>
          </Link>
        ))}
      </div>
    </PageContainer>
  );
}
