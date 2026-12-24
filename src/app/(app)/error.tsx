"use client";

import { PageContainer } from "@/components/app/page-header";
import { ErrorState } from "@/components/ui/error-state";

/** Route-level error boundary for the authenticated app. */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // Surface the error for diagnostics without leaking it into the UI.
  console.error(error);

  return (
    <PageContainer>
      <div className="rounded-xl border bg-background shadow-xs">
        <ErrorState
          title="This page couldn't load"
          description="An unexpected error interrupted this screen. Try again — if it keeps happening, the MeetingOS team will want to know."
          onRetry={reset}
        />
        {error.digest ? <p className="pb-6 text-center text-[13px] text-muted-foreground">Reference: {error.digest}</p> : null}
      </div>
    </PageContainer>
  );
}
