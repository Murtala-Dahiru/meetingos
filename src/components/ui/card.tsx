import { cn } from "@/lib/utils";

/**
 * Card: a bounded object (a meeting, a contact, a form). Hairline border, no
 * shadow. Inside a `.flat-cards` layout the same component renders as a flat
 * section (top hairline, no box) — layouts choose, components don't change.
 */
export function Card({ className, ...props }: React.ComponentPropsWithRef<"div">) {
  return (
    <div
      data-slot="card"
      className={cn("rounded-xl border bg-background text-foreground", className)}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.ComponentPropsWithRef<"div">) {
  return <div data-slot="card-header" className={cn("flex flex-col gap-1 p-5 pb-3", className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.ComponentPropsWithRef<"h3">) {
  return <h3 className={cn("text-[13px] font-semibold tracking-tight text-foreground", className)} {...props} />;
}

export function CardDescription({ className, ...props }: React.ComponentPropsWithRef<"p">) {
  return <p className={cn("text-sm leading-relaxed text-muted-foreground", className)} {...props} />;
}

export function CardContent({ className, ...props }: React.ComponentPropsWithRef<"div">) {
  return <div data-slot="card-content" className={cn("px-5 pb-5", className)} {...props} />;
}

export function CardFooter({ className, ...props }: React.ComponentPropsWithRef<"div">) {
  return <div data-slot="card-footer" className={cn("flex items-center gap-2 px-5 pb-5", className)} {...props} />;
}
