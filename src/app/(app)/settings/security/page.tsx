import type { Metadata } from "next";
import { SecuritySettings } from "@/components/settings/account";
import { signedInUser } from "@/lib/server/settings/page";
import { listSessions, securityHistory, twoStepOn } from "@/lib/server/settings/security";

export const metadata: Metadata = { title: "Security" };

export default async function SecuritySettingsPage() {
  const user = await signedInUser();
  const [twoStep, sessions, history] = await Promise.all([twoStepOn(user.id), listSessions(user.id), securityHistory(user.id)]);
  return <SecuritySettings twoStep={twoStep} sessions={sessions} history={history} />;
}
