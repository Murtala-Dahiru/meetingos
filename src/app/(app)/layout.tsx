import { AppShell } from "@/components/app/app-shell";
import { RetryAccount } from "@/components/app/retry-account";
import { PreferencesProvider } from "@/lib/preferences";
import { AccountProvider, type Account } from "@/lib/account-context";
import { reportError } from "@/lib/server/report-error";
import { getPreferences } from "@/lib/server/settings/preferences";
import { chosenTimeZone } from "@/lib/server/settings/schedule";
import { getTenantContext } from "@/lib/server/tenant";

/** The frame stands without it, but somebody should know. */
function failed<T>(part: string, error: unknown, instead: T): T {
  reportError(error, { where: `app frame: ${part}`, kind: "request" });
  return instead;
}

export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Route access is enforced by src/proxy.ts and by each page/API; this only
  // supplies the signed-in identity and organizations to the shell (null on
  // the guest join page).
  // A database that doesn't answer is not the same as nobody being signed in.
  const tenant = await getTenantContext().catch((error) => failed("account", error, "failed" as const));
  const account: Account | null = tenant && tenant !== "failed"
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

  const [preferences, timeZone] = account ? await Promise.all([getPreferences(account.id).catch((error) => failed("preferences", error, null)), chosenTimeZone(account.id).catch((error) => failed("time zone", error, null))]) : [null, null];

  return (
    <AccountProvider account={account}>
      <PreferencesProvider key={account?.id ?? "guest"} account={preferences} timeZone={timeZone}>
        {tenant === "failed" ? <RetryAccount /> : null}
        <AppShell>{children}</AppShell>
      </PreferencesProvider>
    </AccountProvider>
  );
}
