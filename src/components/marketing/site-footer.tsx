import Link from "next/link";
import { Logo } from "@/components/shared/logo";
import { routes } from "@/lib/routes";

const groups = [
  {
    title: "Product",
    links: [
      { label: "Follow one meeting", href: "/#product" },
      { label: "Features", href: "/#features" },
      { label: "Solutions", href: "/#solutions" },
      { label: "Questions", href: "/#faq" },
    ],
  },
  {
    title: "Account",
    links: [
      { label: "Get started", href: routes.signUp },
      { label: "Sign in", href: routes.signIn },
      { label: "Support", href: routes.support },
    ],
  },
  {
    title: "Trust",
    links: [
      { label: "Security", href: "/#security" },
      { label: "Privacy notice", href: routes.privacy },
      { label: "Terms of service", href: routes.terms },
      { label: "Cookies", href: routes.cookies },
    ],
  },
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
      <div className="mx-auto w-full max-w-[1200px] px-6 py-14 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="max-w-xs">
            <Logo />
            <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
              One workspace for chat, meetings, scheduling and the people you work with.
            </p>
          </div>
          {groups.map((group) => (
            <nav key={group.title} aria-label={group.title} className="grid content-start gap-3">
              <p className="text-sm font-semibold text-foreground">{group.title}</p>
              {group.links.map((link) => (
                <FooterLink key={link.href} label={link.label} href={link.href} />
              ))}
            </nav>
          ))}
        </div>
        <div className="mt-12 flex flex-col gap-3 border-t pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-subtle-foreground">
            © {new Date().getFullYear()} MeetingOS
          </p>
          <p className="text-xs text-subtle-foreground">
            Early access
          </p>
        </div>
      </div>
    </footer>
  );
}
