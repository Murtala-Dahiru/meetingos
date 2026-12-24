"use client";

import * as React from "react";
import { Command as CommandPrimitive } from "cmdk";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

/**
 * Command palette primitives (cmdk) styled to the MeetingOS system. Used for
 * the global ⌘K search dialog and comboboxes.
 */

export function Command({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      className={cn("overflow-hidden rounded-xl bg-elevated text-foreground", className)}
      {...props}
    />
  );
}

export function CommandInput({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof CommandPrimitive.Input>) {
  return (
    <div className="flex items-center gap-2.5 border-b px-4">
      <Search className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
      <CommandPrimitive.Input
        className={cn(
          "h-11 w-full bg-transparent text-sm text-foreground placeholder:text-subtle-foreground outline-none disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
    </div>
  );
}

export function CommandList({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      className={cn("max-h-80 overflow-y-auto overflow-x-hidden px-1.5 pb-4 pt-1.5", className)}
      {...props}
    />
  );
}

export function CommandEmpty(props: React.ComponentPropsWithRef<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      className="py-8 text-center text-sm text-subtle-foreground"
      {...props}
    />
  );
}

export function CommandGroup({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      className={cn(
        "overflow-hidden py-1",
        "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function CommandItem({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      className={cn(
        "relative flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-foreground outline-none transition-colors data-[selected=true]:bg-surface-strong data-[selected=true]:text-foreground data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function CommandShortcut({ className, ...props }: React.ComponentPropsWithRef<"span">) {
  return (
    <span
      className={cn(
        "ml-auto shrink-0 text-2xs font-medium tracking-wide text-subtle-foreground",
        className,
      )}
      {...props}
    />
  );
}

/** The global ⌘K dialog. Compose the content from Command* parts. */
export function CommandDialog({
  open,
  onOpenChange,
  children,
  title = "Search",
  className,
  selected,
  onSelectedChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
  title?: string;
  /** The highlighted row, for lists that arrive later. */
  selected?: string;
  onSelectedChange?: (value: string) => void;
  className?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className={cn("top-[18%] translate-y-0 gap-0 overflow-hidden p-0 [&>button:last-child]:right-3 [&>button:last-child]:top-2", className)}
      >
        <span className="sr-only">
          <DialogTitle>{title}</DialogTitle>
        </span>
        <Command value={selected} onValueChange={onSelectedChange}>{children}</Command>
      </DialogContent>
    </Dialog>
  );
}
