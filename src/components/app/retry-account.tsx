"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

/** Shown (as nothing) while the account couldn't be looked up: asks again until it can, and keeps what is on the screen. */
export function RetryAccount() {
  const router = useRouter();
  React.useEffect(() => {
    const timer = window.setInterval(() => router.refresh(), 6_000);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}
