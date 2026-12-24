import { ProductShot } from "@/components/marketing/product-shot";
import { SectionHeading, SectionShell } from "@/components/marketing/section";

/** What surrounds the meeting, in the order a working day uses it. */
export function FeaturesSection({ aiConfigured, mailConfigured }: { aiConfigured: boolean; mailConfigured: boolean }) {
  return (
    <SectionShell id="features" tone="muted">
      <SectionHeading title="The work around the meeting is here too." description="A chat becomes a call, a mail becomes an appointment, and a name opens everything you share with that person." />

      <figure className="mt-14">
        <ProductShot src="/product/communicate.png" alt="Communicate with sample data: channels and direct messages beside the conversation of a project channel" />
        <Caption title="Communicate" text="Direct messages, groups, channels and threads, with files, voice messages and calls. The meetings a channel leads to stay attached to it." />
      </figure>

      <div className="mt-20 grid gap-x-10 gap-y-16 lg:grid-cols-2">
        <Part
          title="Inbox"
          text={`Mail from the accounts you connect, sorted by who is waiting for you, with follow-ups that return until they are done.${mailConfigured ? "" : " Connecting Gmail or Outlook isn't switched on yet."}`}
          src="/product/inbox.png"
          alt="The inbox with sample data and an open conversation"
        />
        <Part title="Calendar" text="Your events, your working hours and a booking page of your own. Every meeting is one click from its room." src="/product/calendar.png" alt="A week in the calendar with sample events" />
        <Part title="People" text="One card for each person: how you know them, when you last spoke, and what you promised each other." src="/product/people.png" alt="A person's page with sample data: history, notes and open commitments" />
        <Part
          title="Intelligence"
          text={
            aiConfigured
              ? "Search meetings, decisions and commitments in one place, or ask a question and get a written answer that names its sources."
              : "Search meetings, decisions and commitments in one place, and open the record behind every result. Written answers and summaries need an AI provider and aren't switched on yet."
          }
          src="/product/intelligence.png"
          alt="Intelligence with sample data: a search across meetings, decisions and commitments"
        />
      </div>
    </SectionShell>
  );
}

function Caption({ title, text }: { title: string; text: string }) {
  return (
    <figcaption className="mt-7 grid gap-x-12 gap-y-2 lg:grid-cols-2">
      <h3 className="text-[26px] font-semibold tracking-[-0.025em] text-foreground">{title}</h3>
      <p className="max-w-[52ch] text-[17px] leading-7 text-muted-foreground">{text}</p>
    </figcaption>
  );
}

function Part({ title, text, src, alt }: { title: string; text: string; src: string; alt: string }) {
  return (
    <div>
      <ProductShot src={src} alt={alt} sizes="(min-width: 1024px) 580px, (min-width: 640px) 100vw, 200vw" />
      <h3 className="mt-7 text-[22px] font-semibold tracking-[-0.022em] text-foreground">{title}</h3>
      <p className="mt-1.5 max-w-[52ch] text-[16px] leading-7 text-muted-foreground">{text}</p>
    </div>
  );
}
