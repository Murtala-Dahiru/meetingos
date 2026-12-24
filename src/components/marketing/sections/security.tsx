import Link from "next/link";
import { SectionHeading, SectionShell } from "@/components/marketing/section";
import { routes } from "@/lib/routes";

/** Each line describes something the code does today (TESTING.md names the tests). */
const facts = [
  { title: "Checked on the server", text: "Every request is checked against your account, your organization and your role. The browser never talks to the database." },
  { title: "Hosts decide who is in", text: "Waiting room, passcode, lock and remove. Somebody who was removed can't come back with the same link." },
  { title: "Asked before being written down", text: "Each person agrees before their words are added to a transcript, and a recording is announced to everyone in the room." },
  { title: "Connected accounts", text: "Access to a mailbox or calendar you connect is stored encrypted and never sent to the browser. You can disconnect it in Settings." },
  { title: "What is still ahead", text: "There has been no outside security audit, and we hold no certification. Single sign-on isn't available." },
];

export function SecuritySection() {
  return (
    <SectionShell id="security" tone="muted">
      <div className="grid gap-x-16 gap-y-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHeading title="Security, without the fine print." description="What protects your conversations today, and what doesn't exist yet." />
          <Link href={routes.privacy} className="mt-6 inline-block rounded-sm text-[16px] font-medium text-brand-700 underline underline-offset-4 hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">Read the privacy notice</Link>
        </div>
        <dl className="divide-y border-y">
          {facts.map((fact) => (
            <div key={fact.title} className="grid gap-x-8 gap-y-1 py-6 sm:grid-cols-[13rem_minmax(0,1fr)]">
              <dt className="text-[16px] font-semibold leading-7 text-foreground">{fact.title}</dt>
              <dd className="text-[16px] leading-7 text-muted-foreground">{fact.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </SectionShell>
  );
}
