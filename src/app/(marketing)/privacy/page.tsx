import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalSection, ToDecide } from "@/components/marketing/legal-page";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: "Privacy notice", description: "What MeetingOS stores, why, who can see it, and what guests share when they join or book.", alternates: { canonical: routes.privacy } };

export default function PrivacyPage() {
  return (
    <LegalPage draft updated="24 December 2026" title="Privacy notice" intro="What MeetingOS stores about you, who can see it, and what happens when you join a meeting or book a time as a guest.">
      <LegalSection title="Who is responsible">
        <p><ToDecide>legal name, address and contact of the company running MeetingOS</ToDecide></p>
      </LegalSection>
      <LegalSection title="If you have an account">
        <ul>
          <li><strong>Your account:</strong> name, email address, a password stored only as a hash by our sign-in provider, and the profile details and picture you add.</li>
          <li><strong>What you make:</strong> messages, files, events, meetings, notes, decisions, commitments and contacts.</li>
          <li><strong>What you connect:</strong> if you connect a mailbox or calendar, its messages and events are copied so you can work with them here. The access keys are stored encrypted. Files you add to a message are kept until it is sent or discarded.</li>
          <li><strong>Security records:</strong> sign-ins and administrative changes.</li>
        </ul>
      </LegalSection>
      <LegalSection title="If you join a meeting as a guest">
        <p>You type a name. The people in the meeting see it, and hear and see you when you turn on your microphone or camera. Your name, the times you joined and left, and what you write in the chat are kept with the meeting and can be read by its host. A cookie remembers you, so you can come back to the same meeting.</p>
        <p>Your words are only added to a transcript if you agree when asked. Transcripts use the speech recognition of your browser, which in Chrome is a service run by Google.</p>
      </LegalSection>
      <LegalSection title="If you book a time">
        <p>Your name, email address and the answers you type go to the person you are booking with, and are used to hold the appointment and to tell you about changes. You get no account and no marketing email.</p>
      </LegalSection>
      <LegalSection title="Who can see it">
        <p>Content belongs to you or your organization. Other people see what you share with them: the members of a conversation, the participants of a meeting, the people you allow in your profile settings. Owners and admins manage the members of their organization and see its log of administrative changes.</p>
      </LegalSection>
      <LegalSection title="Services used to run MeetingOS">
        <ul>
          <li><strong>Supabase</strong> for sign-in, account emails and the database.</li>
          <li><strong>LiveKit</strong> for sound and video in calls.</li>
          <li><strong>Google or Microsoft</strong>, only if you connect an account with them.</li>
          <li><strong>An AI provider</strong>, only where one is set up. The text needed for a summary or an answer is sent to it. <ToDecide>name of the provider and its terms, once chosen</ToDecide></li>
        </ul>
        <p>MeetingOS has no advertising and no analytics from other companies.</p>
        <p>Data received from Google is used and passed on only as the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a> allows, including its Limited Use rules: only for the features you see here, never for advertising, never sold, and never used to train general AI models.</p>
      </LegalSection>
      <LegalSection title="How long it is kept, and your choices">
        <p>You can change your profile, disconnect accounts and delete your own content in the app. <ToDecide>how long each kind of data is kept, how to request a copy or deletion, and the rights that apply in each country</ToDecide></p>
        <p>Questions go to <Link href={routes.support}>support</Link>. The cookies we set are listed under <Link href={routes.cookies}>cookies</Link>.</p>
      </LegalSection>
    </LegalPage>
  );
}
