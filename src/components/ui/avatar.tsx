"use client";

import * as React from "react";
import * as AvatarPrimitive from "@radix-ui/react-avatar";
import { cn, getInitials } from "@/lib/utils";

const avatarSizes = {
  xs: "size-6 text-2xs",
  sm: "size-7 text-xs",
  md: "size-8 text-[13px]",
  lg: "size-10 text-sm",
  xl: "size-12 text-base",
} as const;

export interface AvatarProps
  extends React.ComponentPropsWithRef<typeof AvatarPrimitive.Root> {
  /** Full name used for the initials fallback. */
  name: string;
  src?: string;
  size?: keyof typeof avatarSizes;
}

export function Avatar({ name, src, size = "md", className, ...props }: AvatarProps) {
  return (
    <AvatarPrimitive.Root
      className={cn(
        "relative flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full border border-border bg-brand-50 font-medium text-brand-700",
        avatarSizes[size],
        className,
      )}
      {...props}
    >
      {src ? <AvatarPrimitive.Image src={src} alt={name} className="size-full object-cover" /> : null}
      <AvatarPrimitive.Fallback delayMs={src ? 200 : 0}>
        {getInitials(name)}
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}

export interface AvatarGroupProps extends React.ComponentPropsWithRef<"div"> {
  /** Rendered Avatars. */
  children: React.ReactNode;
  max?: number;
}

/** Overlapping avatar stack. Pass Avatars as children; overflow is hidden. */
export function AvatarGroup({ children, className, ...props }: AvatarGroupProps) {
  return (
    <div className={cn("flex items-center -space-x-2", className)} {...props}>
      {React.Children.map(children, (child) =>
        React.isValidElement(child)
          ? React.cloneElement(child as React.ReactElement<Record<string, unknown>>, {
              className: cn(
                (child.props as { className?: string }).className,
                "ring-2 ring-background",
              ),
            })
          : child,
      )}
    </div>
  );
}
