import Link from "next/link";
import { Compass } from "lucide-react";
import { Logo } from "@/components/shared/logo";
import { EmptyState } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

export default function NotFound() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center bg-surface px-6">
      <Link
        href={routes.home}
        aria-label="MeetingOS home"
        className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
      >
        <Logo />
      </Link>
      <div className="mt-10 w-full max-w-md rounded-2xl border bg-background p-6 shadow-xs">
        <EmptyState
          icon={Compass}
          title="This page doesn't exist"
          description="The link may be out of date, or the page hasn't shipped yet. Everything that exists is one click away."
          actions={
            <>
              <Link
                href={routes.home}
                className={cn(
                  buttonVariants({ variant: "primary", size: "sm" }),
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                )}
              >
                Back to the website
              </Link>
              <Link
                href={routes.app.home}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                )}
              >
                Open the workspace
              </Link>
            </>
          }
        />
      </div>
    </div>
  );
}
