import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { SectionHeading, SectionShell } from "@/components/marketing/section";

const faqs = [
  {
    question: "What exactly is MeetingOS?",
    answer:
      "MeetingOS is a professional communication and meeting operating system: one workspace for email and chat (Universal Inbox), scheduling, native video meetings, AI memory, and relationship context. The connecting idea is Conversation Continuity — everything you learn in one interaction is carried into the next.",
  },
  {
    question: "Which integrations are available today?",
    answer:
      "None yet — and we say so plainly. Gmail, Outlook, Google Calendar, Zoom, Google Meet, Microsoft Teams, and Slack are all planned and clearly labeled as such across the product. Native video meetings, scheduling, and AI memory are first-party features and don't depend on any integration.",
  },
  {
    question: "Can I run video meetings without connecting anything?",
    answer:
      "Yes — video meetings are native to MeetingOS, not a wrapper around another tool. The meeting workspace in this preview shows the design: stage, chat, notes, and transcript in one contextual surface.",
  },
  {
    question: "Is my data used to train AI models?",
    answer:
      "No. Your conversations, meetings, and notes are never used to train our models. AI features run on your data to help you, not on your data to help us.",
  },
  {
    question: "Are the prices on this page final?",
    answer:
      "No. Pricing is preliminary while plans are under review, and the page says so. Nothing is charged during the preview, and final plans will be published before accounts can be billed.",
  },
  {
    question: "When can I start using it?",
    answer:
      "MeetingOS is being built in the open, phase by phase. This preview ships the full product foundation — website, onboarding, workspace shell, and every module's designed home. Accounts open as the backend services come online; the sign-up flow is ready for that day.",
  },
];

export function FaqSection() {
  return (
    <SectionShell id="faq">
      <SectionHeading
        eyebrow="FAQ"
        title="Questions, answered honestly"
        description="Including the ones other products prefer to hedge."
      />
      <div className="mx-auto mt-12 max-w-3xl">
        <Accordion type="single" collapsible className="rounded-xl border bg-background px-6 shadow-xs">
          {faqs.map((faq, index) => (
            <AccordionItem key={faq.question} value={`faq-${index}`} className="last:border-b-0">
              <AccordionTrigger>{faq.question}</AccordionTrigger>
              <AccordionContent>{faq.answer}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </SectionShell>
  );
}
