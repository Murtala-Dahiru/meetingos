import { Skeleton } from "@/components/ui/skeleton";

/** The shape of Home, so what loads arrives where it will stay. */
export default function HomeLoading() {
  return (
    <div role="status" aria-label="Loading" className="mx-auto w-full max-w-[1320px] px-4 pb-16 pt-5 sm:px-6 lg:px-10 lg:pt-7">
      <Skeleton className="h-4 w-44" />
      <Skeleton className="mt-2 h-8 w-72 max-w-full" />
      <Skeleton className="mt-3 h-5 w-full max-w-xl" />
      <div className="mt-6 grid grid-cols-3 gap-2 sm:flex">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-16 rounded-xl sm:h-9 sm:w-28 sm:rounded-lg" />
        ))}
      </div>
      <div className="mt-8 grid gap-12 lg:grid-cols-[minmax(0,1fr)_352px]">
        <div className="space-y-4">
          <Skeleton className="h-6 w-3/5" />
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-10" />
          ))}
          <Skeleton className="h-28 rounded-xl" />
        </div>
        <Skeleton className="h-52 rounded-xl" />
      </div>
    </div>
  );
}
