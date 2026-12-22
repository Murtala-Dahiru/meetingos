"use client";

import * as React from "react";

/** The signed-in account, resolved on the server (null for guests). */
export interface Account {
  id: string;
  name: string;
  email: string;
}

const AccountContext = React.createContext<Account | null>(null);

export function AccountProvider({ account, children }: { account: Account | null; children: React.ReactNode }) {
  return <AccountContext.Provider value={account}>{children}</AccountContext.Provider>;
}

export function useAccount(): Account | null {
  return React.useContext(AccountContext);
}
