import Link from "next/link";
import { Logo } from "@/components/shared/logo";
import { buttonVariants } from "@/components/ui/button";

const signInHref = (next: string) => `/sign-in?next=${encodeURIComponent(next)}`;

/** The top of every page a visitor without an account sees around a meeting. */
export function GuestHeader({ signInTo }: { signInTo?: string }) {
  return (
    <header className="absolute inset-x-0 top-0 flex h-16 items-center justify-between px-4 pt-[env(safe-area-inset-top)] sm:px-6 [@media(max-height:480px)]:h-12">
      <Link href="/" aria-label="MeetingOS home" className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
        <Logo />
      </Link>
      {signInTo ? <Link href={signInHref(signInTo)} className={buttonVariants({ variant: "ghost", size: "sm" })}>Sign in</Link> : null}
    </header>
  );
}

/** Instead of the join page, when there is no meeting to join. */
export function JoinProblem({ title, signInTo, children }: { title: string; signInTo?: string; children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-svh flex-col justify-center px-4 py-20 sm:px-6">
      <GuestHeader />
      <div className="mx-auto w-full max-w-lg animate-fade-in">
        <h1 className="text-[28px] font-semibold leading-[1.15] tracking-[-0.03em] text-foreground text-balance">{title}</h1>
        <p className="mt-3 text-[15px] leading-6 text-muted-foreground">{children}</p>
        <div className="mt-7 flex flex-wrap gap-2">
          {signInTo ? <Link href={signInHref(signInTo)} className={buttonVariants({ size: "lg" })}>Sign in</Link> : null}
          <Link href="/" className={buttonVariants({ variant: "outline", size: "lg" })}>Go to MeetingOS</Link>
        </div>
      </div>
    </div>
  );
}
