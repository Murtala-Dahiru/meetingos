import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HomeView } from "@/components/home/home-view";
import { getSessionUser } from "@/lib/server/session";
import { getTodaySnapshot } from "@/lib/server/home/today";

export const metadata: Metadata = {
  title: "Home",
  description: "Your day, assembled — briefing, next meeting, priorities, and what needs attention.",
};

export default async function HomePage() {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");

  const snapshot = await getTodaySnapshot({ id: user.id, email: user.email, name: user.name });
  return <HomeView initialSnapshot={snapshot} />;
}
