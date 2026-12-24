import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The canonical button. Sizes map to the compact control scale used across
 * the app; every variant shares the same focus ring, transition, and disabled
 * treatment. `loading` swaps in a spinner and disables interaction.
 */
const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-[background-color,border-color,color,box-shadow,opacity,transform] duration-150 ease-out active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        /** Ink — the default primary action. */
        primary:
          "bg-ink text-ink-foreground shadow-xs hover:bg-ink-hover",
        /** Cobalt — reserved for intelligence and the single most important CTA on a surface. */
        accent: "bg-brand-600 text-white shadow-xs hover:bg-brand-700 dark:hover:bg-brand-500",
        /** Join, when the meeting is running or about to start. Nothing else. */
        live: "bg-live-600 text-white shadow-xs hover:brightness-95",
        secondary:
          "bg-surface-strong text-foreground hover:bg-border",
        outline:
          "border border-border-strong bg-background text-foreground shadow-xs hover:border-subtle-foreground/40 hover:bg-surface",
        ghost:
          "text-muted-foreground hover:bg-surface-strong hover:text-foreground active:bg-surface-strong",
        destructive:
          "bg-danger-600 text-white shadow-xs hover:bg-danger-700 active:bg-danger-800 focus-visible:ring-danger-500/60",
      },
      size: {
        xs: "h-7 gap-1.5 px-2.5 text-xs",
        sm: "h-8 px-3 text-[13px]",
        md: "h-9 px-3.5",
        lg: "h-10 px-4",
        icon: "size-9",
        "icon-sm": "size-8",
        "icon-xs": "size-7 [&_svg]:size-3.5",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

export interface ButtonProps
  extends React.ComponentPropsWithRef<"button">,
    VariantProps<typeof buttonVariants> {
  /** Shows a spinner and disables the button. */
  loading?: boolean;
}

export function Button({
  className,
  variant,
  size,
  loading = false,
  disabled,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export { buttonVariants };
