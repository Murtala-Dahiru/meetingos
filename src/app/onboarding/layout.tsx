import { PreferencesProvider } from "@/lib/preferences";
import { getSessionUser } from "@/lib/server/session";
import { getPreferences } from "@/lib/server/settings/preferences";
import { chosenTimeZone } from "@/lib/server/settings/schedule";

export default async function OnboardingLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await getSessionUser().catch(() => null);
  const [preferences, timeZone] = user ? await Promise.all([getPreferences(user.id).catch(() => null), chosenTimeZone(user.id).catch(() => null)]) : [null, null];
  return (
    <PreferencesProvider account={preferences} timeZone={timeZone}>
      <div className="min-h-svh bg-background">{children}</div>
    </PreferencesProvider>
  );
}
