import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ContactImport } from "@/components/people/contact-import";
import { listAddressBooks } from "@/lib/server/people/address-books";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Import people" };

export default async function ContactImportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const query = await searchParams;
  const connection = typeof query.connection === "string" ? { result: query.connection, provider: typeof query.provider === "string" ? query.provider : null } : null;
  return <ContactImport books={await listAddressBooks(user.id)} connection={connection} />;
}
