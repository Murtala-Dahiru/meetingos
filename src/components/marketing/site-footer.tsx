import Link from "next/link";
import { Logo } from "@/components/shared/logo";
import { Badge } from "@/components/ui/badge";
import { routes } from "@/lib/routes";

const productLinks = [
  { label: "Capabilities", href: "#product" },
  { label: "Universal Inbox", href: "#inbox" },
  { label: "Video meetings", href: "#meetings" },
  { label: "AI Memory", href: "#memory" },
  { label: "Integrations", href: "#integrations" },
  { label: "Pricing", href: "#pricing" },
];

const workspaceLinks = [
  { label: "Explore the workspace", href: routes.app.home },
  { label: "Onboarding tour", href: routes.onboarding },
  { label: "Sign in", href: routes.signIn },
  { label: "Create account", href: routes.signUp },
];

const aboutLinks = [
  { label: "How MeetingOS works", href: "#how-it-works" },
  { label: "Conversation Continuity", href: "#continuity" },
  { label: "Security & privacy", href: "#security" },
  { label: "FAQ", href: "#faq" },
];

function FooterLink({ label, href }: { label: string; href: string }) {
  const isInternalApp = href.startsWith("/") && !href.startsWith("/#");
  const className =
    "rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60";
  return isInternalApp ? (
    <Link href={href} className={className}>
      {label}
    </Link>
  ) : (
    <a href={href} className={className}>
      {label}
    </a>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t bg-surface">
      <div className="mx-auto w-full max-w-6xl px-6 py-14 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="max-w-xs">
            <Logo />
            <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
              The professional communication and meeting operating system. Every conversation,
              meeting, and relationship — in one workspace.
            </p>
            <div className="mt-5">
              <Badge variant="warning">In active development</Badge>
            </div>
          </div>
          <nav aria-label="Product" className="grid content-start gap-3">
            <p className="text-sm font-semibold text-foreground">Product</p>
            {productLinks.map((link) => (
              <FooterLink key={link.href} label={link.label} href={link.href} />
            ))}
          </nav>
          <nav aria-label="Workspace" className="grid content-start gap-3">
            <p className="text-sm font-semibold text-foreground">Workspace</p>
            {workspaceLinks.map((link) => (
              <FooterLink key={link.href} label={link.label} href={link.href} />
            ))}
          </nav>
          <nav aria-label="Learn" className="grid content-start gap-3">
            <p className="text-sm font-semibold text-foreground">Learn</p>
            {aboutLinks.map((link) => (
              <FooterLink key={link.href} label={link.label} href={link.href} />
            ))}
          </nav>
        </div>
        <div className="mt-12 flex flex-col gap-3 border-t pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-subtle-foreground">
            © {new Date().getFullYear()} MeetingOS. All rights reserved.
          </p>
          <p className="text-xs text-subtle-foreground">
            Privacy policy and terms of service will be published at launch.
          </p>
        </div>
      </div>
    </footer>
  );
}
