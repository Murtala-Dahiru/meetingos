"use client";

import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { cn } from "@/lib/utils";

/**
 * Segmented control built on Radix RadioGroup — full keyboard support and
 * radiogroup semantics for free. Use for small mutually-exclusive choices
 * (e.g. "12h / 24h"); use Tabs for content panels.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  size = "md",
  className,
  "aria-label": ariaLabel,
}: {
  options: { value: T; label: string }[];
  value: T;
  onValueChange: (value: T) => void;
  size?: "sm" | "md";
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <RadioGroupPrimitive.Root
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-lg bg-surface-strong p-0.5",
        className,
      )}
      aria-label={ariaLabel}
    >
      {options.map((option) => (
        <label key={option.value} className="relative cursor-pointer">
          <RadioGroupPrimitive.Item
            value={option.value}
            className="peer sr-only"
            aria-label={option.label}
          />
          <span
            className={cn(
              "block whitespace-nowrap rounded-[7px] font-medium text-muted-foreground transition-[background-color,color,box-shadow] duration-150 hover:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500/60 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-background peer-data-[state=checked]:bg-background peer-data-[state=checked]:text-foreground peer-data-[state=checked]:shadow-sm dark:peer-data-[state=checked]:bg-border-strong",
              size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-[13px]",
            )}
          >
            {option.label}
          </span>
        </label>
      ))}
    </RadioGroupPrimitive.Root>
  );
}
