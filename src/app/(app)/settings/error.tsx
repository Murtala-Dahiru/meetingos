"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";

/** One category that doesn't load leaves the navigation and the others alone. */
export default function SettingsError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  React.useEffect(() => console.error("[settings]", error.digest ?? error.message), [error]);
  return (
    <div role="alert" className="border-y py-8">
      <h1 className="text-title-3 font-semibold text-foreground">These settings can&apos;t be loaded</h1>
      <p className="mt-1 max-w-lg text-body text-muted-foreground">Nothing was changed. The other categories still work.</p>
      <Button className="mt-4" variant="outline" onClick={retry}>Try again</Button>
    </div>
  );
}
