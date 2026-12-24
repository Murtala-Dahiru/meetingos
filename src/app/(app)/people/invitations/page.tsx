import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { InvitationsView } from "@/components/people/invitations-view";
import { listInvitations } from "@/lib/server/people/invitations";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Invitations" };

export default async function InvitationsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  return <InvitationsView {...(await listInvitations(user))} />;
}
