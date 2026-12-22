import { cn } from "@/lib/utils";

/**
 * Shared control styling for inputs and textareas. Focus shows a soft brand
 * ring plus a brand border; errors are driven by `aria-invalid` so the state
 * stays accessible and single-sourced.
 */
export const inputControlClass =
  "w-full rounded-lg border border-border-strong bg-background text-sm text-foreground shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-subtle-foreground hover:border-muted-foreground/40 focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/15 disabled:cursor-not-allowed disabled:border-border disabled:bg-surface disabled:text-subtle-foreground aria-[invalid=true]:border-danger-600 aria-[invalid=true]:focus-visible:border-danger-600 aria-[invalid=true]:focus-visible:ring-danger-500/15";

interface InputProps extends React.ComponentPropsWithRef<"input"> {
  leadingIcon?: React.ReactNode;
  trailingSlot?: React.ReactNode;
}

export function Input({ className, leadingIcon, trailingSlot, ...props }: InputProps) {
  return (
    <div className="relative">
      {leadingIcon ? (
        <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-subtle-foreground [&_svg]:size-4">
          {leadingIcon}
        </span>
      ) : null}
      <input
        className={cn(
          inputControlClass,
          "h-9 px-3",
          leadingIcon && "pl-9",
          trailingSlot && "pr-9",
          className,
        )}
        {...props}
      />
      {trailingSlot ? (
        <span className="absolute inset-y-0 right-0 flex items-center pr-2.5">{trailingSlot}</span>
      ) : null}
    </div>
  );
}

export type TextareaProps = React.ComponentPropsWithRef<"textarea">;

export function Textarea({ className, ...props }: TextareaProps) {
  return (
    <textarea className={cn(inputControlClass, "min-h-24 resize-y px-3 py-2", className)} {...props} />
  );
}
