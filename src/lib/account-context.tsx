"use client";

import * as React from "react";

export type OrgRole = "owner" | "admin" | "member";

export interface OrgSummary {
  organizationId: string;
  name: string;
  personal: boolean;
  role: OrgRole;
}

/** The signed-in account and its organizations, resolved on the server (null for guests). */
export interface Account {
  id: string;
  name: string;
  email: string;
  activeOrganization: OrgSummary;
  memberships: OrgSummary[];
}

const AccountContext = React.createContext<Account | null>(null);

export function AccountProvider({ account, children }: { account: Account | null; children: React.ReactNode }) {
  return <AccountContext.Provider value={account}>{children}</AccountContext.Provider>;
}

export function useAccount(): Account | null {
  return React.useContext(AccountContext);
}
