import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { getContactProfile, getContactMeetings, getContactConversations, getContactSharedContext } from "@/lib/server/people/profile";
import { getContactCommitments } from "@/lib/server/people/commitments";
import { listOrganizations } from "@/lib/server/people/organizations";
import { ContactProfileView, type ProfileTab } from "@/components/people/contact-profile";

export const metadata: Metadata = {
  title: "Contact profile",
  description: "One person, every authorized connection between you and them.",
};

/**
 * The unified contact profile page. One parallel pass for the profile
 * aggregate and every tab's data; all of it scoped by ownership and the
 * meeting access ladder, so only authorized history renders.
 */

const TABS: ProfileTab[] = ["overview", "activity", "meetings", "conversations", "commitments", "context", "copilot"];

export default async function ContactProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ contactId: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const { contactId } = await params;
  const { tab: tabParam } = await searchParams;
  const tabValue = Array.isArray(tabParam) ? tabParam[0] : tabParam;
  const tab = TABS.includes(tabValue as ProfileTab) ? (tabValue as ProfileTab) : "overview";

  const profile = await getContactProfile(user, contactId);
  if (!profile) notFound();

  const [meetings, conversations, commitments, context, organizations, tagRows] = await Promise.all([
    getContactMeetings(user, contactId),
    getContactConversations(user.id, contactId),
    getContactCommitments(user, contactId),
    getContactSharedContext(user, contactId),
    listOrganizations(user.id),
    prisma.contactTag.findMany({
      where: { userId: user.id },
      orderBy: { label: "asc" },
      include: { _count: { select: { assignments: true } } },
    }),
  ]);

  return (
    <ContactProfileView
      profile={profile}
      sections={{ meetings, conversations, commitments, context }}
      filterOptions={{
        organizations: organizations.map((org) => ({ id: org.id, name: org.name })),
        tags: tagRows.map((tag) => ({ id: tag.id, label: tag.label, colorToken: tag.colorToken, count: tag._count.assignments })),
      }}
      initialTab={tab}
    />
  );
}
