import Link from "next/link";
import { CalendarDays, CheckCircle2, Mail, Video } from "lucide-react";
import { Logo } from "@/components/shared/logo";
import { routes } from "@/lib/routes";

/** One conversation's path through MeetingOS — illustrative, not account data. */
const thread = [
  { icon: Mail, label: "Email", detail: "A question arrives in the inbox" },
  { icon: CalendarDays, label: "Scheduled", detail: "Time is found without the back-and-forth" },
  { icon: Video, label: "Meeting", detail: "Agenda, notes and decisions in one room" },
  { icon: CheckCircle2, label: "Follow-up", detail: "Commitments tracked until they close" },
];

export default function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* Brand panel — always ink, in both themes */}
      <aside className="relative hidden min-w-0 flex-col justify-between overflow-hidden bg-[#0c0e12] p-10 text-white lg:flex xl:p-14">
        <Link
          href={routes.home}
          aria-label="MeetingOS home"
          className="relative w-fit rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
        >
          <Logo tone="dark" />
        </Link>

        <div className="relative max-w-md">
          <h2 className="text-balance text-[48px] font-semibold leading-none tracking-[-0.045em] text-white xl:text-[60px]">
            Meetings that <span className="text-[#9db0ff]">remember.</span>
          </h2>
          <ol className="relative mt-10 space-y-5" aria-label="How a conversation moves through MeetingOS">
            <span aria-hidden="true" className="absolute bottom-3 left-[15px] top-3 w-px bg-white/15" />
            {thread.map((step) => (
              <li key={step.label} className="relative flex items-start gap-4">
                <span className="relative flex size-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#0c0e12]">
                  <step.icon className="size-3.5 text-white/80" strokeWidth={1.8} aria-hidden="true" />
                </span>
                <span className="pt-1">
                  <span className="block text-sm font-medium text-white">{step.label}</span>
                  <span className="block text-sm text-white/65">{step.detail}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>

        <p className="relative text-[13px] text-white/60">
          Guests join meetings and book a time without an account.
        </p>
      </aside>

      {/* Content panel */}
      <div className="flex min-w-0 flex-col bg-background">
        <div className="flex flex-1 items-center justify-center px-6 py-12 sm:px-12">{children}</div>
        <p className="px-6 pb-8 text-center text-xs text-subtle-foreground">
          © {new Date().getFullYear()} MeetingOS
        </p>
      </div>
    </div>
  );
}

