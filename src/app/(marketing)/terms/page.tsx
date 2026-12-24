import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalSection, ToDecide } from "@/components/marketing/legal-page";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: "Terms of service", description: "Draft terms for using MeetingOS during early access.", alternates: { canonical: routes.terms } };

export default function TermsPage() {
  return (
    <LegalPage draft updated="24 December 2026" title="Terms of service" intro="The points an agreement for MeetingOS has to settle, with what is already clear from the product.">
      <LegalSection title="Who you agree with"><p><ToDecide>legal name and address of the company, and the law that applies</ToDecide></p></LegalSection>
      <LegalSection title="Early access"><p>MeetingOS is still being developed. Features change, and the service can be interrupted. Keep your own copy of anything you can&apos;t afford to lose.</p></LegalSection>
      <LegalSection title="Your account"><p>Use an email address that belongs to you, keep your password to yourself, and tell us if somebody else gets in. Owners and admins are responsible for whom they invite to their organization.</p></LegalSection>
      <LegalSection title="Your content"><p>What you write, upload and record stays yours, or your organization&apos;s. MeetingOS needs to store it and show it to the people you share it with in order to work. <ToDecide>the exact licence</ToDecide></p></LegalSection>
      <LegalSection title="Fair use"><p>Don&apos;t use MeetingOS to break the law, to harass people, to send unwanted mass messages, or to get into accounts or systems that aren&apos;t yours. Many places require consent before a conversation is recorded: ask first.</p></LegalSection>
      <LegalSection title="Prices, liability and ending the agreement"><p><ToDecide>prices and payment, limits of liability, notice periods, and what happens to data afterwards</ToDecide></p></LegalSection>
      <LegalSection title="Privacy"><p>How data is handled is described in the <Link href={routes.privacy}>privacy notice</Link>.</p></LegalSection>
    </LegalPage>
  );
}
