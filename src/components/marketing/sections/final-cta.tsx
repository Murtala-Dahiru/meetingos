import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

/** Closing call to action: one decision, stated plainly. */
export function FinalCtaSection() {
  return (
    <section className="bg-brand-600 text-white">
      <div className="mx-auto w-full max-w-[1200px] px-5 py-24 text-center sm:px-6 sm:py-36 lg:px-8">
        <h2 className="mx-auto max-w-[16ch] text-balance text-[42px] font-semibold leading-none tracking-[-0.045em] sm:text-[76px]">Stop starting from zero.</h2>
        <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link href={routes.signUp} className={cn(buttonVariants({ size: "lg" }), "h-12 rounded-xl bg-white px-6 text-[16px] text-[#14161c] hover:bg-white/90 focus-visible:ring-white focus-visible:ring-offset-brand-600")}>
            Get started
          </Link>
          <Link href={routes.signIn} className="rounded-lg px-4 py-3 text-[16px] font-medium text-white underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            Sign in
          </Link>
        </div>
      </div>
    </section>
  );
}
