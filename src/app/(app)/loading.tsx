import { Skeleton } from "@/components/ui/skeleton";

/**
 * Route-level loading state: the shape of a MeetingOS working page (compact
 * header with actions, a filter row, then list rows) so content arrives into
 * the layout it will occupy instead of replacing a generic card grid.
 */
export default function AppLoading() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="mx-auto w-full max-w-[1400px] animate-fade-in px-4 pb-10 pt-5 sm:px-6 lg:px-8"
    >
      <div className="flex items-center justify-between">
        <Skeleton className="h-7 w-40" />
        <div className="flex gap-2">
          <Skeleton className="h-8 w-24 rounded-lg" />
          <Skeleton className="h-8 w-28 rounded-lg" />
        </div>
      </div>
      <div className="mt-5 flex items-center justify-between border-b pb-3">
        <Skeleton className="h-8 w-56 rounded-lg" />
        <Skeleton className="h-8 w-64 rounded-lg" />
      </div>
      <div className="mt-2 divide-y">
        {Array.from({ length: 7 }).map((_, index) => (
          <div key={index} className="flex items-center gap-4 py-3.5">
            <Skeleton className="h-4 w-14" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
        ))}
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
