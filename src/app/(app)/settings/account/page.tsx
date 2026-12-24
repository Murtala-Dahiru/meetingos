import type { Metadata } from "next";
import { AccountSettings } from "@/components/settings/account";
import { context } from "@/lib/server/settings/page";
import { pendingEmail } from "@/lib/server/settings/security";

export const metadata: Metadata = { title: "Account" };

export default async function AccountSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, memberships } = await context();
  const [pending, query] = await Promise.all([pendingEmail(user.id), searchParams]);
  return <AccountSettings key={pending ?? user.email} email={user.email} verified={user.emailVerifiedAt !== null} pending={pending} changed={query.email === "changed"} memberships={memberships} />;
}
