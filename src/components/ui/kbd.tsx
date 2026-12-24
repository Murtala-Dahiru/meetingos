import { cn } from "@/lib/utils";

/** Keyboard hint, e.g. <Kbd>⌘</Kbd> <Kbd>K</Kbd>. */
export function Kbd({ className, ...props }: React.ComponentPropsWithRef<"kbd">) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-border bg-surface px-1 font-mono text-[10px] font-medium text-subtle-foreground",
        className,
      )}
      {...props}
    />
  );
}
