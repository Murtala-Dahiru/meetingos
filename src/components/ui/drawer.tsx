"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { DialogOverlay } from "@/components/ui/dialog";

/**
 * Side drawer (sheet) for contextual detail panels. Built on Radix Dialog so
 * it inherits focus trapping, escape handling, and scroll lock.
 */
export function Drawer({
  open,
  onOpenChange,
  side = "right",
  className,
  focusPanel = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side?: "left" | "right";
  className?: string;
  /** Focus the panel itself on opening, not its first button (whose tooltip would open). */
  focusPanel?: boolean;
  children: React.ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogOverlay />
        <DialogPrimitive.Content
          onOpenAutoFocus={focusPanel ? (event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          } : undefined}
          className={cn(
            "fixed inset-y-0 z-50 flex w-full max-w-md flex-col border bg-elevated shadow-xl outline-none",
            side === "right" &&
              "right-0 rounded-l-2xl border-l data-[state=open]:animate-slide-in-right data-[state=closed]:animate-slide-out-right",
            side === "left" &&
              "left-0 rounded-r-2xl border-r data-[state=open]:animate-slide-in-left data-[state=closed]:animate-slide-out-left",
            className,
          )}
        >
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function DrawerHeader({ className, ...props }: React.ComponentPropsWithRef<"div">) {
  return (
    <div className={cn("flex items-start justify-between gap-4 border-b p-5", className)} {...props} />
  );
}

export function DrawerTitle({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn("text-sm font-semibold tracking-tight text-foreground", className)}
      {...props}
    />
  );
}

export function DrawerDescription({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn("mt-0.5 text-sm leading-relaxed text-muted-foreground", className)}
      {...props}
    />
  );
}

export function DrawerBody({ className, ...props }: React.ComponentPropsWithRef<"div">) {
  return <div className={cn("flex-1 overflow-y-auto p-5", className)} {...props} />;
}

export function DrawerFooter({ className, ...props }: React.ComponentPropsWithRef<"div">) {
  return (
    <div className={cn("flex justify-end gap-2.5 border-t p-5", className)} {...props} />
  );
}

export function DrawerCloseButton({
  className,
  ...props
}: React.ComponentPropsWithRef<typeof DialogPrimitive.Close>) {
  return (
    <DialogPrimitive.Close
      className={cn(
        "rounded-md p-1.5 text-subtle-foreground transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
        className,
      )}
      aria-label="Close panel"
      {...props}
    >
      <X className="size-4" aria-hidden="true" />
    </DialogPrimitive.Close>
  );
}
