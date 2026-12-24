import { Skeleton } from "@/components/ui/skeleton";

/** The calendar's own outline, so nothing jumps when it arrives. */
export default function CalendarLoading() {
  return (
    <div
      role="status"
      aria-label="Loading your calendar"
      className="flex h-[calc(100svh-var(--chrome-h)-3.5rem-env(safe-area-inset-bottom))] overflow-hidden md:h-[calc(100svh-var(--chrome-h))]"
    >
      <div className="hidden w-60 shrink-0 space-y-6 border-r p-4 lg:block">
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-4 w-36" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between gap-4 border-b px-4">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-7 w-40" />
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-x md:grid-cols-7">
          {Array.from({ length: 7 }, (_, day) => (
            <div key={day} className={day === 0 ? "" : "max-md:hidden"}>
              {Array.from({ length: 14 }, (_, hour) => (
                <div key={hour} className="h-14 border-b" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
