"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";

/** A whole page that failed, outside the signed-in app. The reference finds it in the server's log. */
export function ErrorPage({ error, retry, title = "This page couldn't load", description = "Something went wrong on our side. Try again in a moment." }: { error: Error & { digest?: string }; retry: () => void; title?: string; description?: string }) {
  React.useEffect(() => console.error("[page]", error.digest ?? error.message), [error]);
  return (
    <main className="flex min-h-[70svh] flex-col justify-center bg-background px-6 py-16 sm:px-12">
      <div role="alert">
        <h1 className="max-w-[18ch] text-balance text-[32px] font-semibold leading-tight tracking-[-0.03em] text-foreground sm:text-[44px]">{title}</h1>
        <p className="mt-4 max-w-[46ch] text-[16px] leading-7 text-muted-foreground">{description}</p>
      </div>
      <div className="mt-7 flex flex-wrap gap-3">
        <Button size="lg" onClick={retry}>Try again</Button>
      </div>
      {error.digest ? <p className="mt-6 text-[13px] text-muted-foreground">Reference: {error.digest}</p> : null}
    </main>
  );
}
