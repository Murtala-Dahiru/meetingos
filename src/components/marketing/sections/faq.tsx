import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { SectionHeading, SectionShell } from "@/components/marketing/section";

const faqs = [
  {
    question: "Do my guests need an account?",
    answer: "No. Anyone with a meeting link can join from a browser, if the host allows guests, and anyone with a booking link can choose a time. An account is only needed to host, or to use chat, the inbox and the calendar.",
  },
  {
    question: "Does it work without connecting anything?",
    answer: "Yes. Chat, video meetings, scheduling, people and meeting records are part of MeetingOS. Mail and outside calendars are optional and show up once their provider has been set up for this installation.",
  },
  {
    question: "What does the AI do, and what does it see?",
    answer: "AI writes summaries and answers from your own records and names its sources. It only runs when an AI provider is set up for this installation. The text needed for an answer is then sent to that provider. Everything else, search included, works without it.",
  },
  {
    question: "Which browsers are supported?",
    answer: "MeetingOS is tested in Chrome. Other current browsers may work, but calls haven't been tested in them yet.",
  },
  {
    question: "How finished is it?",
    answer: "It is in early access. What this page shows works today, except where it says otherwise, and things will still change. Keep your own copy of anything you can't afford to lose.",
  },
];

export function FaqSection() {
  return (
    <SectionShell id="faq">
      <div className="grid gap-12 lg:grid-cols-12">
      <SectionHeading
        className="lg:col-span-4"
        title="Questions, answered plainly."
      />
      <div className="lg:col-span-8">
        <Accordion type="single" collapsible className="border-t">
          {faqs.map((faq, index) => (
            <AccordionItem key={faq.question} value={`faq-${index}`} className="last:border-b-0">
              <AccordionTrigger>{faq.question}</AccordionTrigger>
              <AccordionContent>{faq.answer}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
      </div>
    </SectionShell>
  );
}
