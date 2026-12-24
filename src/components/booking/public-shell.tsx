import Link from "next/link";
import { Logo } from "@/components/shared/logo";
import { cn } from "@/lib/utils";

/** Frame of every page a guest can open without an account. */
export function PublicShell({ wide = false, embedded = false, children }: { wide?: boolean; embedded?: boolean; children: React.ReactNode }) {
  if (embedded) return <main className="bg-background">{children}</main>;
  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <main className="flex flex-1 flex-col sm:px-6 sm:pt-[max(2.5rem,8vh)]">
        <div className={cn("mx-auto w-full flex-1 bg-background sm:flex-none sm:rounded-2xl sm:border", wide ? "max-w-[60rem]" : "max-w-xl")}>{children}</div>
      </main>
      <footer className="flex items-center justify-center gap-2 bg-background px-6 py-6 text-caption text-subtle-foreground sm:bg-transparent">
        Scheduling by
        <Link href="/" className="rounded-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60" aria-label="MeetingOS home">
          <Logo />
        </Link>
      </footer>
    </div>
  );
}

/** Shown for links that expired, were mistyped or never existed. */
export function LinkProblem({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <PublicShell>
      <div className="px-6 py-12 sm:p-10">
        <h1 className="text-title-2 font-semibold">{title}</h1>
        <p className="mt-2 max-w-md text-body text-muted-foreground">{children}</p>
      </div>
    </PublicShell>
  );
}
