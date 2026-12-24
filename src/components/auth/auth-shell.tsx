import Link from "next/link";
import { Logo } from "@/components/shared/logo";
import { routes } from "@/lib/routes";

/** Centered content column used by every authentication screen. */
export function AuthShell({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="w-full max-w-[360px]">
      <Link
        href={routes.home}
        aria-label="MeetingOS home"
        className="mb-8 inline-flex rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 lg:hidden"
      >
        <Logo />
      </Link>
      <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.025em] text-foreground">{title}</h1>
      {description ? (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
      ) : null}
      <div className="mt-8">{children}</div>
      {footer ? <div className="mt-8 text-sm text-muted-foreground">{footer}</div> : null}
    </div>
  );
}
