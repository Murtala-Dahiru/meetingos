import Link from "next/link";
import { ProductShot } from "@/components/marketing/product-shot";
import { buttonVariants } from "@/components/ui/button";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

/** The claim, who it is for, one decision, and the product itself. */
export function Hero() {
  return (
    <section className="relative overflow-hidden bg-gradient-to-b from-background from-35% to-brand-100">
      <div className="mx-auto w-full max-w-[1200px] px-5 pt-16 text-center sm:px-6 sm:pt-24 lg:px-8">
        <h1 className="mx-auto max-w-[15ch] text-balance text-[46px] font-semibold leading-[0.98] tracking-[-0.05em] text-foreground sm:text-[76px] lg:text-[96px]">
          Meetings that <span className="text-brand-600">remember.</span>
        </h1>
        <p className="mx-auto mt-6 max-w-[52ch] text-pretty text-[18px] leading-7 text-muted-foreground sm:text-[21px] sm:leading-8">
          MeetingOS is one workspace for teams whose work happens in conversations: chat, video meetings, scheduling, the people you work with, and what was decided.
        </p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link href={routes.signUp} className={cn(buttonVariants({ variant: "accent", size: "lg" }), "h-12 w-full max-w-xs rounded-xl px-6 text-[16px] sm:w-auto")}>
            Get started
          </Link>
          <a href="#product" className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-12 rounded-xl px-5 text-[16px] text-foreground")}>
            Follow one meeting
          </a>
        </div>
        <p className="mt-4 text-[13px] text-muted-foreground">Early access. Runs in your browser, no card asked for.</p>
      </div>
      <div className="mx-auto mt-14 w-full max-w-[1320px] px-3 pb-16 sm:mt-20 sm:px-6 sm:pb-24">
        <ProductShot src="/product/home.png" alt="MeetingOS Home with sample data: what needs you, the next meeting with its agenda, and new messages" priority sizes="(min-width: 1320px) 1280px, (min-width: 640px) 100vw, 200vw" />
      </div>
    </section>
  );
}
