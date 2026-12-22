import { AppShell } from "@/components/app/app-shell";
import { PreferencesProvider } from "@/lib/preferences";
import { AccountProvider } from "@/lib/account-context";
import { getSessionUser } from "@/lib/server/session";

export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Route access is enforced by src/proxy.ts and by each page/API; this only
  // supplies the signed-in identity to the shell (null on the guest join page).
  const user = await getSessionUser().catch(() => null);
  const account = user ? { id: user.id, name: user.name, email: user.email } : null;

  return (
    <AccountProvider account={account}>
      <PreferencesProvider>
        <AppShell>{children}</AppShell>
      </PreferencesProvider>
    </AccountProvider>
  );
}
