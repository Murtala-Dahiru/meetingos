import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ContactProfileView, type ProfileTab } from "@/components/people/contact-profile";
import { PersonProfileView } from "@/components/people/person-profile";
import { personHref } from "@/lib/people/identity";
import { cardOf, loadPerson } from "@/lib/server/people/person";
import { getContactProfile } from "@/lib/server/people/profile";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Profile" };

const TABS: ProfileTab[] = ["overview", "activity", "meetings", "conversations", "organizations", "commitments", "context", "prepare"];

/** The person comes with the page; each section is read when it is opened. */
export default async function ContactProfilePage({ params, searchParams }: { params: Promise<{ contactId: string }>; searchParams: Promise<{ tab?: string | string[] }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const [{ contactId: raw }, { tab }] = await Promise.all([params, searchParams]);
  const contactId = decodeURIComponent(raw);
  const subject = await loadPerson(user, contactId);
  if (!subject) notFound();
  // One address per person: old links to a merged contact, or a username of somebody the user has as a contact.
  const initialTab = TABS.find((item) => item === tab) ?? "overview";
  if (subject.person.ref !== contactId) redirect(`${personHref(subject.person.ref)}${initialTab === "overview" ? "" : `?tab=${initialTab}`}`);
  if (!subject.person.own) return <PersonProfileView key={contactId} card={await cardOf(user, subject.person)} initialTab={initialTab} />;
  const [profile, card] = await Promise.all([getContactProfile(user, subject), cardOf(user, subject.person)]);
  return <ContactProfileView key={contactId} profile={profile} card={card} initialTab={initialTab} />;
}
