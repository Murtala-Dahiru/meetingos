"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, ExternalLink, LogOut, Settings } from "lucide-react";
import { NavItem } from "@/components/app/nav-item";
import { Logo } from "@/components/shared/logo";
import { Separator } from "@/components/ui/separator";
import { modules } from "@/lib/config";
import { beforeSignOut } from "@/lib/communicate/before-sign-out";
import { routes } from "@/lib/routes";
import {
  Drawer,
  DrawerBody,
  DrawerCloseButton,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useAccount } from "@/lib/account-context";

/** Mobile navigation drawer — the full sidebar experience on small screens. */
export function MobileNav({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const account = useAccount();
  const workspaceName = account?.activeOrganization.name ?? "Personal Workspace";

  return (
    <Drawer open={open} onOpenChange={onOpenChange} side="left" className="max-w-xs">
      <DrawerHeader>
        <div>
          <DrawerTitle>Navigation</DrawerTitle>
          <p className="mt-0.5 text-xs text-subtle-foreground">{workspaceName}</p>
        </div>
        <DrawerCloseButton />
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-1">
        <Link
          href={routes.home}
          onClick={() => onOpenChange(false)}
          className="mb-2 flex items-center gap-2.5 rounded-lg p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
        >
          <Logo />
        </Link>

        {modules.map((module) => (
          <NavItem
            key={module.id}
            href={module.href}
            icon={module.icon}
            label={module.name}
            collapsed={false}
            onClick={() => onOpenChange(false)}
          />
        ))}

        <Separator className="my-3" />

        <NavItem
          href={routes.settings.root}
          icon={Settings}
          label="Settings"
          collapsed={false}
          onClick={() => onOpenChange(false)}
        />
        <NavItem
          href={routes.settings.organization}
          icon={Building2}
          label="Organization"
          collapsed={false}
          onClick={() => onOpenChange(false)}
        />

        <Separator className="my-3" />

        <Link
          href={routes.home}
          onClick={() => onOpenChange(false)}
          className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
        >
          <ExternalLink className="size-4.5" aria-hidden="true" />
          MeetingOS website
        </Link>
        <button
          type="button"
          onClick={async () => {
            // End the Supabase session server-side (not just navigate away).
            onOpenChange(false);
            await beforeSignOut();
            await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => undefined);
            router.replace(routes.signIn);
            router.refresh();
          }}
          className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium text-muted-foreground transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
        >
          <LogOut className="size-4.5" aria-hidden="true" />
          Sign out
        </button>
      </DrawerBody>
    </Drawer>
  );
}
