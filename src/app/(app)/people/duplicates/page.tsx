import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DuplicatesView } from "@/components/people/duplicates-view";
import { findDuplicateSuggestions, listMergeHistory } from "@/lib/server/people/duplicates";
import { possibleAccounts } from "@/lib/server/people/search";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Duplicates and merges" };

export default async function DuplicatesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const [suggestions, history, accounts] = await Promise.all([findDuplicateSuggestions(user.id), listMergeHistory(user.id), possibleAccounts(user)]);
  return <DuplicatesView suggestions={suggestions} history={history} accounts={accounts} />;
}
