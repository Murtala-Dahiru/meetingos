import Link from "next/link";
import { routes } from "@/lib/routes";
import { peekOnboarding } from "@/lib/server/onboarding-state";

/** One line on Home for people who put off their setup. It goes when the setup is done. */
export async function SetupReminder() {
  const { status } = await peekOnboarding().catch(() => ({ status: "none" as const }));
  if (status !== "pending" && status !== "later") return null;
  return (
    <p className="mx-auto w-full max-w-[1320px] px-4 pt-5 text-[13px] leading-5 text-muted-foreground sm:px-6 lg:px-10">
      Your account isn&apos;t fully set up.{" "}
      <Link href={routes.onboarding} className="font-medium text-brand-700 underline underline-offset-4 hover:text-brand-800 focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">Finish it in a minute</Link>
    </p>
  );
}
