import { redirect } from "next/navigation";
import { routes } from "@/lib/routes";

/** Scheduling lives in the calendar now; old links keep working. */
export default async function OldSchedulingSettings({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams;
  redirect(typeof tab === "string" ? `${routes.settings.scheduling}?tab=${encodeURIComponent(tab)}` : routes.settings.scheduling);
}
