import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <div role="status" aria-label="Loading settings">
      <Skeleton className="h-7 w-44" />
      <Skeleton className="mt-2.5 h-4 w-72 max-w-full" />
      <div className="mt-10 space-y-7">{[0, 1, 2, 3].map((row) => <div key={row} className="flex items-center justify-between gap-8 border-b pb-6"><div className="flex-1 space-y-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-3.5 w-64 max-w-full" /></div><Skeleton className="h-8 w-24" /></div>)}</div>
    </div>
  );
}
