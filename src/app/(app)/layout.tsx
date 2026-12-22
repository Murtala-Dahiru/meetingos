import { AppShell } from "@/components/app/app-shell";
import { PreferencesProvider } from "@/lib/preferences";
import { AccountProvider, type Account } from "@/lib/account-context";
import { getTenantContext } from "@/lib/server/tenant";

export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Route access is enforced by src/proxy.ts and by each page/API; this only
  // supplies the signed-in identity and organizations to the shell (null on
  // the guest join page).
  const tenant = await getTenantContext().catch(() => null);
  const account: Account | null = tenant
    ? {
        id: tenant.user.id,
        name: tenant.user.name,
        email: tenant.user.email,
        activeOrganization: {
          organizationId: tenant.organization.id,
          name: tenant.organization.name,
          personal: tenant.organization.personal,
          role: tenant.role,
        },
        memberships: tenant.memberships,
      }
    : null;

  return (
    <AccountProvider account={account}>
      <PreferencesProvider>
        <AppShell>{children}</AppShell>
      </PreferencesProvider>
    </AccountProvider>
  );
}
