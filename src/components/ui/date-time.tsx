import { cn } from "@/lib/utils";
import { inputControlClass } from "@/components/ui/input";

/**
 * Native date and time controls, styled to the system. Richer custom pickers
 * (scheduling UI, availability) arrive with the Calendar module — these stay
 * honest, accessible, and keyboard-friendly.
 */
export function DateField({
  className,
  ...props
}: React.ComponentPropsWithRef<"input">) {
  return (
    <input
      type="date"
      className={cn(inputControlClass, "h-9 px-2.5", className)}
      {...props}
    />
  );
}

export function TimeField({
  className,
  ...props
}: React.ComponentPropsWithRef<"input">) {
  return (
    <input
      type="time"
      className={cn(inputControlClass, "h-9 px-2.5", className)}
      {...props}
    />
  );
}
