import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border font-medium [&_svg]:size-3",
  {
    variants: {
      variant: {
        neutral: "border-transparent bg-surface-strong text-muted-foreground",
        brand: "border-brand-100 bg-brand-50 text-brand-700",
        success: "border-success-200 bg-success-50 text-success-700",
        warning: "border-warning-200 bg-warning-50 text-warning-700",
        danger: "border-danger-200 bg-danger-50 text-danger-700",
        info: "border-info-200 bg-info-50 text-info-700",
        outline: "border-border bg-transparent text-muted-foreground",
      },
      size: {
        sm: "px-2 py-0 text-2xs",
        md: "px-2 py-0.5 text-xs",
      },
    },
    defaultVariants: {
      variant: "neutral",
      size: "sm",
    },
  },
);

export interface BadgeProps
  extends React.ComponentPropsWithRef<"span">,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, size, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant, size }), className)} {...props} />;
}
