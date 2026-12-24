import { ProductShot } from "@/components/marketing/product-shot";
import { SectionHeading } from "@/components/marketing/section";
import { cn } from "@/lib/utils";

/**
 * One meeting, start to finish: the same sample meeting before, during and
 * after. The order is the argument, so the parts carry times, not numbers.
 */
export function StorySection() {
  return (
    <div id="product" className="scroll-mt-16">
      <section className="mx-auto w-full max-w-[1200px] px-5 pb-10 pt-24 sm:px-6 sm:pt-36 lg:px-8">
        <SectionHeading
          className="max-w-3xl"
          title="Most tools stop when the call ends. MeetingOS keeps what came of it."
          description="Follow one client meeting through a day."
        />
      </section>

      <Chapter
        time="Before"
        title="You walk in prepared."
        text="The agenda, the documents and the promises still open from last time are on one page. Colleagues you invite see the same page."
        src="/product/prepare.png"
        alt="A meeting page before the call: purpose, invited people, agenda with times, and what is still open"
      />

      <section id="meetings" className="scroll-mt-16 bg-[#0c0e12] py-24 text-white sm:py-32">
        <div className="mx-auto w-full max-w-[1200px] px-5 sm:px-6 lg:px-8">
          <ChapterText tone="dark" time="During" title="You stay in the conversation." text="Video is built in. The topic being discussed is always in sight, and notes, decisions and actions are written down beside the faces, by everyone at once." />
        </div>
        <div className="mx-auto mt-14 w-full max-w-[1320px] px-3 sm:px-6">
          <ProductShot tone="dark" focus="right" src="/product/room.png" alt="A meeting room with sample people and the shared agenda beside them" sizes="(min-width: 1320px) 1280px, (min-width: 640px) 100vw, 200vw" />
        </div>
      </section>

      <Chapter
        id="memory"
        time="After"
        title="Nothing gets lost."
        text="The decisions with their reasons, and every action with an owner and a date. What stays open shows up on Home, and again before the next meeting."
        src="/product/record.png"
        alt="The record of a finished meeting: summary, two decisions with reasons, and three actions with owners and dates"
      />
    </div>
  );
}

function ChapterText({ time, title, text, tone = "light" }: { time: string; title: string; text: string; tone?: "light" | "dark" }) {
  const dark = tone === "dark";
  return (
    <div className="grid gap-x-12 gap-y-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-end">
      <h3 className="text-balance text-[38px] font-semibold leading-[1.04] tracking-[-0.04em] sm:text-[60px]">
        <span className={cn("block", dark ? "text-[#9db0ff]" : "text-brand-600")}>{time}</span>
        {title}
      </h3>
      <p className={cn("max-w-[46ch] text-pretty text-[17px] leading-7 sm:text-[19px] sm:leading-8", dark ? "text-white/70" : "text-muted-foreground")}>{text}</p>
    </div>
  );
}

function Chapter({ id, src, alt, ...text }: { id?: string; time: string; title: string; text: string; src: string; alt: string }) {
  return (
    <section id={id} className="scroll-mt-16 py-20 sm:py-28">
      <div className="mx-auto w-full max-w-[1200px] px-5 sm:px-6 lg:px-8">
        <ChapterText {...text} />
        <ProductShot src={src} alt={alt} className="mt-12 sm:mt-14" />
      </div>
    </section>
  );
}
