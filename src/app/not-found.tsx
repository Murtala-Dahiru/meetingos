import Link from "next/link";
import { Logo } from "@/components/shared/logo";
import { buttonVariants } from "@/components/ui/button";
import { routes } from "@/lib/routes";

export default function NotFound() {
  return (
    <div className="flex min-h-svh flex-col bg-background px-6 py-8 sm:px-12">
      <Link href={routes.home} aria-label="MeetingOS home" className="w-fit rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
        <Logo />
      </Link>
      <main className="flex flex-1 flex-col justify-center pb-16">
        <h1 className="max-w-[14ch] text-balance text-[44px] font-semibold leading-none tracking-[-0.045em] text-foreground sm:text-[72px]">This page isn&apos;t here.</h1>
        <p className="mt-5 max-w-[46ch] text-[17px] leading-7 text-muted-foreground">The link may be old, or something was moved or deleted. Your meetings and messages are where you left them.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href={routes.app.home} className={buttonVariants({ size: "lg" })}>Open my workspace</Link>
          <Link href={routes.home} className={buttonVariants({ variant: "outline", size: "lg" })}>Go to the website</Link>
        </div>
      </main>
    </div>
  );
}
