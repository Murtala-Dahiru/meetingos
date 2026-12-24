import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalSection } from "@/components/marketing/legal-page";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: "Support", description: "Help with signing in, joining a meeting and bookings.", alternates: { canonical: routes.support } };

export default function SupportPage() {
  const address = process.env.SUPPORT_EMAIL;
  return (
    <LegalPage title="Support" intro="The answers people need most often, and how to reach us.">
      <LegalSection title="I can't sign in">
        <p><Link href={routes.forgotPassword}>Reset your password</Link>. If you never confirmed your email address, <Link href={routes.signIn}>sign in</Link> with your password and you can have the confirmation sent again. Open the links in the browser you asked for them in.</p>
      </LegalSection>
      <LegalSection title="I can't get into a meeting">
        <ul>
          <li>Open the link you were sent. You don&apos;t need an account, unless the host doesn&apos;t allow guests.</li>
          <li>If you are waiting to be let in, the host has to admit you.</li>
          <li>If nobody hears or sees you, allow the microphone and camera for this site in your browser, then load the page again.</li>
        </ul>
      </LegalSection>
      <LegalSection title="I want to change a booking"><p>Use the link shown when you booked, or in the email about it. If you no longer have it, ask the person you booked with.</p></LegalSection>
      <LegalSection title="Contact">
        {address ? <p>Write to <a href={`mailto:${address}`}>{address}</a>.</p> : <p>A contact address hasn&apos;t been published yet. If you were invited by somebody, they can help you with your organization.</p>}
      </LegalSection>
    </LegalPage>
  );
}
