import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { Logo } from "@/components/shared/logo";
import { routes } from "@/lib/routes";

const highlights = [
  "Universal Inbox, calendar, native meetings, and AI memory in one workspace",
  "Conversation Continuity — context carried into every next interaction",
  "Security and privacy designed in, with no training on your data",
];

export default function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="grid min-h-svh lg:grid-cols-2">
      {/* Brand panel */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-brand-950 p-10 lg:flex xl:p-14">
        <Link
          href={routes.home}
          aria-label="MeetingOS home"
          className="w-fit rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
        >
          <Logo tone="dark" />
        </Link>

        <div className="max-w-md">
          <h2 className="text-display-sm font-semibold tracking-tight text-white">
            One workspace for every professional conversation.
          </h2>
          <ul className="mt-8 space-y-4">
            {highlights.map((highlight) => (
              <li key={highlight} className="flex items-start gap-3">
                <CheckCircle2
                  className="mt-0.5 size-4.5 shrink-0 text-brand-300"
                  aria-hidden="true"
                />
                <span className="text-sm leading-relaxed text-brand-100/90">{highlight}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs text-brand-200/60">
          © {new Date().getFullYear()} MeetingOS — built in the open, phase by phase.
        </p>
      </aside>

      {/* Content panel */}
      <div className="flex flex-col bg-surface">
        <div className="flex flex-1 items-center justify-center px-6 py-12 sm:px-12">
          {children}
        </div>
        <p className="px-6 pb-8 text-center text-xs text-subtle-foreground">
          © {new Date().getFullYear()} MeetingOS · Privacy & terms publish at launch
        </p>
      </div>
    </div>
  );
}
