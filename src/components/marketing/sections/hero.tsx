import Link from "next/link";
import { WorkspacePreview } from "@/components/marketing/previews/workspace-preview";
import { buttonVariants } from "@/components/ui/button";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

const linkFocus =
  "rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export function Hero() {
  return (
    <section className="overflow-hidden">
      <div className="mx-auto w-full max-w-6xl px-6 pb-16 pt-16 sm:pb-24 sm:pt-24 lg:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <span className="inline-flex items-center gap-2 rounded-full border bg-surface px-3 py-1 text-xs font-medium text-muted-foreground">
            <span className="relative flex size-1.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand-500 opacity-60" />
              <span className="relative inline-flex size-1.5 rounded-full bg-brand-600" />
            </span>
            Early preview — the foundation is shipping now
          </span>

          <h1 className="mt-6 text-display-lg font-semibold tracking-tight text-foreground sm:text-display-xl">
            Every meeting, message, and relationship —{" "}
            <span className="text-brand-600">one operating system.</span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            MeetingOS brings professional communication, scheduling, video meetings, and AI memory
            into a single workspace — so every conversation picks up where the last one left off.
          </p>

          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href={routes.signUp}
              className={cn(buttonVariants({ size: "lg" }), "w-full sm:w-auto", linkFocus)}
            >
              Get Started
            </Link>
            <a
              href="#product"
              className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full sm:w-auto", linkFocus)}
            >
              Explore MeetingOS
            </a>
          </div>
          <p className="mt-4 text-xs text-subtle-foreground">
            Free while in preview · Accounts open as the backend comes online
          </p>
        </div>

        <div className="mt-14 sm:mt-16">
          <WorkspacePreview />
        </div>
      </div>
    </section>
  );
}
