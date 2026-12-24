import { ProductShot } from "@/components/marketing/product-shot";
import { SectionHeading, SectionShell } from "@/components/marketing/section";

const team = [
  { title: "An organization of its own", text: "Meetings, channels and members belong to the organization. A personal workspace stays separate." },
  { title: "Owners, admins and members", text: "Roles decide who invites people, changes settings and sees the log of administrative changes." },
  { title: "Guests in one conversation", text: "Invite a client to a single channel. They see that channel from the moment they join, and nothing else." },
];

/** Who it is for: people outside, who only have a link, and the team inside. */
export function SolutionsSection() {
  return (
    <SectionShell id="solutions">
      <SectionHeading title="A link is enough for everyone else." description="Clients, candidates and partners need no account and no download to book a time or join a call." />
      <div className="mt-14 grid gap-x-10 gap-y-16 lg:grid-cols-2">
        <Step title="They pick a time" text="Your booking page offers the hours you allow, in the visitor's own time zone. The meeting and its link are made with the booking." src="/product/booking.png" alt="A public booking page with sample data: a month and free times" />
        <Step title="They join in the browser" text="A guest types a name, checks camera and microphone, and waits until you let them in." src="/product/guest.png" alt="The screen a guest sees before joining a meeting" />
      </div>
      <div className="mt-24 grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <h3 className="max-w-[16ch] text-balance text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-foreground sm:text-[38px]">Your team works from the same record.</h3>
        <dl className="divide-y border-y">
          {team.map((item) => (
            <div key={item.title} className="py-6">
              <dt className="text-[17px] font-semibold text-foreground">{item.title}</dt>
              <dd className="mt-1 max-w-[60ch] text-[16px] leading-7 text-muted-foreground">{item.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </SectionShell>
  );
}

function Step({ title, text, src, alt }: { title: string; text: string; src: string; alt: string }) {
  return (
    <div>
      <ProductShot src={src} alt={alt} focus="center" sizes="(min-width: 1024px) 580px, (min-width: 640px) 100vw, 200vw" />
      <h3 className="mt-7 text-[22px] font-semibold tracking-[-0.022em] text-foreground">{title}</h3>
      <p className="mt-1.5 max-w-[52ch] text-[16px] leading-7 text-muted-foreground">{text}</p>
    </div>
  );
}
