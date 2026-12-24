"use client";

import * as React from "react";
import Link from "next/link";
import { Menu } from "lucide-react";
import { Logo } from "@/components/shared/logo";
import { Button, buttonVariants } from "@/components/ui/button";
import { Drawer, DrawerBody, DrawerCloseButton, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

const navLinks = [
  { label: "Product", href: "/#product" },
  { label: "Features", href: "/#features" },
  { label: "Solutions", href: "/#solutions" },
  { label: "Security", href: "/#security" },
];

const linkFocus =
  "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60";

export function SiteHeader() {
  const [scrolled, setScrolled] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);

  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={cn(
        "sticky top-0 z-40 w-full transition-[background-color,border-color,box-shadow] duration-200",
        scrolled
          ? "border-b bg-background/95 backdrop-blur-md"
          : "border-b border-transparent bg-transparent",
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-[1200px] items-center justify-between gap-4 px-5 sm:px-6 lg:px-8">
        <Link href={routes.home} aria-label="MeetingOS home" className={linkFocus}>
          <Logo />
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className={cn(
                "px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
                linkFocus,
              )}
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2.5 md:flex">
          <Link
            href={routes.signIn}
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), linkFocus)}
          >
            Sign in
          </Link>
          <Link
            href={routes.signUp}
            className={cn(buttonVariants({ variant: "primary", size: "sm" }), linkFocus)}
          >
            Get started
          </Link>
        </div>

        <Button
          variant="ghost"
          size="icon"
          className="size-11 md:hidden"
          aria-label="Open menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(true)}
        >
          <Menu />
        </Button>
      </div>

      <Drawer open={menuOpen} onOpenChange={setMenuOpen} side="left" className="max-w-xs">
        <DrawerHeader>
          <DrawerTitle>Menu</DrawerTitle>
          <DrawerCloseButton />
        </DrawerHeader>
        <DrawerBody className="flex flex-col gap-1">
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={() => setMenuOpen(false)}
              className="flex min-h-11 items-center rounded-lg px-3 text-base font-medium text-muted-foreground transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
            >
              {link.label}
            </a>
          ))}
          <div className="mt-4 flex flex-col gap-2.5 border-t pt-4">
            <Link
              href={routes.signIn}
              className={cn(buttonVariants({ variant: "outline" }), linkFocus)}
              onClick={() => setMenuOpen(false)}
            >
              Sign in
            </Link>
            <Link
              href={routes.signUp}
              className={cn(buttonVariants({ variant: "primary" }), linkFocus)}
              onClick={() => setMenuOpen(false)}
            >
              Get started
            </Link>
          </div>
        </DrawerBody>
      </Drawer>
    </header>
  );
}
