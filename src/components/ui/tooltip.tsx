"use client";

import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "@/lib/utils";

const TooltipProvider = TooltipPrimitive.Provider;

interface TooltipProps {
  /** Tooltip text (or node). The child carries the trigger. */
  content: React.ReactNode;
  children: React.ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  className?: string;
  /** When true the tooltip never renders — used to no-op conditionally. */
  hidden?: boolean;
}

/**
 * Convenience wrapper: <Tooltip content="…"><Button /></Tooltip>.
 * For custom composition use TooltipPrimitive parts directly.
 */
function Tooltip({
  content,
  children,
  side = "top",
  align = "center",
  className,
  hidden,
}: TooltipProps) {
  if (hidden) return children;
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className={cn(
            "z-50 max-w-64 rounded-md bg-inverse px-2.5 py-1.5 text-xs font-medium text-inverse-foreground shadow-lg animate-fade-in focus-visible:outline-none",
            className,
          )}
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export { Tooltip, TooltipProvider, TooltipPrimitive };
