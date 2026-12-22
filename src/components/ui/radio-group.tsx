"use client";

import * as React from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { cn } from "@/lib/utils";

export function RadioGroup({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof RadioGroupPrimitive.Root>) {
  return <RadioGroupPrimitive.Root className={cn("grid gap-2", className)} {...props} />;
}

export function RadioGroupItem({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      className={cn(
        "aspect-square size-4 shrink-0 rounded-full border border-border-strong bg-background shadow-xs transition-[border-color,box-shadow] duration-150 hover:border-muted-foreground/50 focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/15 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-brand-600 aria-[invalid=true]:border-danger-600",
        className,
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator className="flex items-center justify-center">
        <span className="size-1.5 rounded-full bg-brand-600" />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupPrimitive.Item>
  );
}

/** Radio option with a clickable title and optional description. */
export function RadioCard({
  value,
  title,
  description,
  icon,
  className,
  ...props
}: React.ComponentPropsWithRef<typeof RadioGroupPrimitive.Item> & {
  value: string;
  title: string;
  description?: string;
  icon?: React.ReactNode;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-xl border bg-background p-4 transition-colors hover:bg-surface/60 has-[[data-state=checked]]:border-brand-500 has-[[data-state=checked]]:ring-4 has-[[data-state=checked]]:ring-brand-500/10",
        className,
      )}
    >
      <RadioGroupPrimitive.Item
        value={value}
        className="mt-0.5 aspect-square size-4 shrink-0 rounded-full border border-border-strong bg-background shadow-xs transition-colors focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/15 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-brand-600"
        {...props}
      >
        <RadioGroupPrimitive.Indicator className="flex items-center justify-center">
          <span className="size-1.5 rounded-full bg-brand-600" />
        </RadioGroupPrimitive.Indicator>
      </RadioGroupPrimitive.Item>
      <span className="grid gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          {icon}
          {title}
        </span>
        {description ? (
          <span className="text-xs leading-relaxed text-muted-foreground">{description}</span>
        ) : null}
      </span>
    </label>
  );
}
