"use client";

import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

export function Checkbox({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      className={cn(
        "peer size-4 shrink-0 rounded-[5px] border border-border-strong bg-background shadow-xs transition-[background-color,border-color,box-shadow] duration-150 hover:border-muted-foreground/50 focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/15 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-brand-600 data-[state=checked]:bg-brand-600 data-[state=indeterminate]:border-brand-600 data-[state=indeterminate]:bg-brand-600 aria-[invalid=true]:border-danger-600",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center text-white">
        {props.checked === "indeterminate" ? (
          <Minus className="size-3 stroke-[3]" aria-hidden="true" />
        ) : (
          <Check className="size-3 stroke-[3]" aria-hidden="true" />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/** Checkbox with a clickable text label, e.g. "Remember me for 30 days". */
export function CheckboxLabel({
  id,
  label,
  description,
  className,
  ...props
}: React.ComponentPropsWithRef<typeof CheckboxPrimitive.Root> & {
  id: string;
  label: React.ReactNode;
  description?: React.ReactNode;
}) {
  return (
    <div className={cn("flex items-start gap-2.5", className)}>
      <Checkbox id={id} className="mt-0.5" {...props} />
      <div className="grid gap-0.5 leading-snug">
        <label htmlFor={id} className="cursor-pointer text-sm text-foreground">
          {label}
        </label>
        {description ? (
          <p className="text-xs text-subtle-foreground">{description}</p>
        ) : null}
      </div>
    </div>
  );
}
