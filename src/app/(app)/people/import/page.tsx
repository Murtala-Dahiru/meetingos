import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/server/session";
import { ContactImport } from "@/components/people/contact-import";

export const metadata: Metadata = {
  title: "Import contacts",
  description: "Bring people in from a CSV — mapped, validated, and previewed before anything is written.",
};

export default async function ContactImportPage() {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  return <ContactImport />;
}
