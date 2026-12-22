"use client";

import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";

export function Switch({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-4 border-transparent bg-border-strong transition-colors duration-200 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/15 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-brand-600 data-[state=unchecked]:hover:bg-muted-foreground/40",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="pointer-events-none block size-4 rounded-full bg-white shadow-sm transition-transform duration-200 ease-emphasized data-[state=checked]:translate-x-4 data-[state=unchecked]:-translate-x-0" />
    </SwitchPrimitive.Root>
  );
}

/** Switch with a clickable label block beside it. */
export function SwitchRow({
  id,
  title,
  description,
  className,
  ...props
}: React.ComponentPropsWithRef<typeof SwitchPrimitive.Root> & {
  id: string;
  title: string;
  description?: string;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-6", className)}>
      <div className="grid gap-0.5">
        <label htmlFor={id} className="cursor-pointer text-sm font-medium text-foreground">
          {title}
        </label>
        {description ? (
          <p className="max-w-md text-xs leading-relaxed text-subtle-foreground">{description}</p>
        ) : null}
      </div>
      <Switch id={id} className="mt-0.5" {...props} />
    </div>
  );
}
