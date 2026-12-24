import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/marketing/legal-page";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: "Cookies", description: "The cookies MeetingOS sets and what each one is for.", alternates: { canonical: routes.cookies } };

const cookies = [
  { name: "sb-…-auth-token", purpose: "Keeps you signed in.", lasts: "Until you sign out, or until the browser closes if you don't stay signed in" },
  { name: "mo_session_only", purpose: "Remembers that you chose not to stay signed in.", lasts: "Until the browser closes" },
  { name: "mo_active_org", purpose: "Remembers which organization you are working in.", lasts: "Until the browser closes" },
  { name: "meetingos_guest", purpose: "Recognizes a guest who comes back to a meeting.", lasts: "24 hours after the last visit to a meeting" },
];

export default function CookiesPage() {
  return (
    <LegalPage draft updated="24 December 2026" title="Cookies" intro="MeetingOS only sets cookies it needs to work. There are none for advertising or for following you across sites.">
      <LegalSection title="What is set">
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="List of cookies">
          <table className="w-full min-w-[520px] border-collapse text-left text-[15px] leading-6">
            <thead><tr className="border-b text-foreground">{["Name", "Purpose", "Lasts"].map((head) => <th key={head} scope="col" className="py-2.5 pr-5 font-semibold">{head}</th>)}</tr></thead>
            <tbody>
              {cookies.map((cookie) => (
                <tr key={cookie.name} className="border-b align-top">
                  <th scope="row" className="py-3 pr-5 font-mono text-[13px] font-normal text-foreground">{cookie.name}</th>
                  <td className="py-3 pr-5">{cookie.purpose}</td>
                  <td className="py-3">{cookie.lasts}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </LegalSection>
      <LegalSection title="Kept in your browser"><p>Your browser also stores settings such as the theme, the width of a list and the layout of Home. Clearing the site data in your browser removes them.</p></LegalSection>
    </LegalPage>
  );
}
