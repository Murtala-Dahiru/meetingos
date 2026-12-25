"use client";

import { PageContainer } from "@/components/app/page-header";
import { ErrorState } from "@/components/ui/error-state";

/** Route-level error boundary for the authenticated app. */
export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  /** Asks the server again. `reset` would only draw the same failure once more. */
  retry: () => void;
}) {
  // Surface the error for diagnostics without leaking it into the UI.
  console.error(error);

  return (
    <PageContainer>
      <div className="rounded-xl border bg-background shadow-xs">
        <ErrorState
          title="This page couldn't load"
          description="Something went wrong on our side. The rest of MeetingOS keeps working. Try again, and if it keeps happening, tell us the reference below."
          onRetry={retry}
        />
        {error.digest ? <p className="pb-6 text-center text-[13px] text-muted-foreground">Reference: {error.digest}</p> : null}
      </div>
    </PageContainer>
  );
}
