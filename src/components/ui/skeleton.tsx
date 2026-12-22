import { cn } from "@/lib/utils";

/** Loading placeholder block. Compose freely; the pulse respects reduced-motion. */
export function Skeleton({ className, ...props }: React.ComponentPropsWithRef<"div">) {
  return <div className={cn("animate-pulse rounded-md bg-surface-strong", className)} {...props} />;
}
