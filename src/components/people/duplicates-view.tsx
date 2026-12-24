"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Combine } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useToast } from "@/components/ui/toast";
import type { DuplicateSuggestion, MergeHistoryEntry } from "@/lib/server/people/duplicates";
import type { AccountMatch } from "@/lib/server/people/search";
import { MergeDialog, PersonCard } from "./merge-dialog";
import { PersonFace } from "./person-identity";
import { PersonTrigger } from "./person-popover";
import { refreshPeople } from "./person-store";
import { Day, linkClass, Section, send } from "./shared";

export function DuplicatesView({ suggestions, history, accounts }: { suggestions: DuplicateSuggestion[]; history: MergeHistoryEntry[]; accounts: AccountMatch[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const [merging, setMerging] = React.useState<DuplicateSuggestion | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  async function act(key: string, body: Record<string, unknown>, title: string, url = "/api/people/merge") {
    setBusy(key);
    const result = await send(url, { body });
    refreshPeople();
    toast(result.ok ? { title, variant: "success" } : { title: "That didn't work", description: result.message, variant: "danger" });
    router.refresh();
    setBusy(null);
  }

  return (
    <PageContainer>
      <PageHeader title="Duplicates and merges" description="Records that may belong to one person. Nothing is merged unless you do it." />
      <div className="mt-6 max-w-3xl space-y-10">
        {suggestions.length === 0 ? <EmptyState icon={Combine} title="No likely duplicates" description="People who share an account, a phone number or a full name would show up here. You can also merge two people from a profile." /> : (
          <Section title="Possibly the same person" action={<span className="text-caption tabular-nums text-muted-foreground">{suggestions.length}</span>}>
            <ul className="divide-y">
              {suggestions.map((item) => (
                <li key={item.key} className="py-4">
                  <p className="mb-2.5 text-[13px] text-muted-foreground">{item.reason}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {[item.a, item.b].map((person) => <Link key={person.id} href={`/people/${person.id}`} className="rounded-lg transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"><PersonCard person={person} /></Link>)}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setMerging(item)}>Compare and merge</Button>
                    <Button size="sm" variant="ghost" loading={busy === item.key} onClick={() => void act(item.key, { action: "dismiss", survivorId: item.a.id, mergedId: item.b.id }, "Kept apart")}>Not the same person</Button>
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {accounts.length > 0 ? (
          <Section title="Are these the same person?" action={<span className="text-caption tabular-nums text-muted-foreground">{accounts.length}</span>}>
            <p className="pt-3 text-[13px] leading-5 text-muted-foreground">They have the same name as somebody you know on MeetingOS, but no address in common. Linking shows that person&apos;s profile on your contact.</p>
            <ul className="divide-y">
              {accounts.map(({ contact, account }) => {
                const key = `${contact.id}:${account.userId}`;
                const answer = (linked: boolean) => void act(key, { contactId: contact.id, person: `u_${account.userId}`, linked }, linked ? "Linked" : "Kept apart", "/api/people/links");
                return (
                  <li key={key} className="py-4">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Link href={`/people/${contact.id}`} className="flex min-w-0 items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
                        <PersonFace name={contact.name} avatarToken={contact.avatarToken} size="md" />
                        <span className="min-w-0 text-[13px]"><span className="block truncate font-medium text-foreground">{contact.name}</span><span className="block truncate text-muted-foreground">Your contact, {contact.emailAddress}</span></span>
                      </Link>
                      <PersonTrigger person={account.ref} name={account.name} className="flex min-w-0 items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-surface">
                        <PersonFace name={account.name} photo={account.photo} userId={account.userId} size="md" />
                        <span className="min-w-0 text-[13px]"><span className="block truncate font-medium text-foreground">{account.name}</span><span className="block truncate text-muted-foreground">@{account.handle}{account.organization ? `, ${account.organization}` : ""}</span></span>
                      </PersonTrigger>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <Button size="sm" variant="outline" loading={busy === key} disabled={busy !== null} onClick={() => answer(true)}>Link them</Button>
                      <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => answer(false)}>Not the same person</Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Section>
        ) : null}
        {history.length > 0 ? (
          <Section title="Earlier merges">
            <ul className="divide-y">
              {history.map((item) => (
                <li key={item.id} className="flex items-center gap-4 py-3">
                  <p className="min-w-0 flex-1 break-words text-body text-foreground">
                    {item.mergedName} into {item.keptId ? <Link href={`/people/${item.keptId}`} className={linkClass}>{item.keptName}</Link> : item.keptName}
                    <span className="block text-caption text-muted-foreground"><Day iso={item.mergedAt} />{item.reversedAt ? <>, undone <Day iso={item.reversedAt} /></> : null}</span>
                  </p>
                  {item.reversedAt ? null : <Button size="sm" variant="outline" loading={busy === item.id} onClick={() => void act(item.id, { action: "revert", mergeId: item.id }, "Merge undone")}>Undo</Button>}
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
      </div>
      {merging ? <MergeDialog survivorId={merging.a.id} mergedId={merging.b.id} onClose={() => setMerging(null)} onMerged={() => router.refresh()} /> : null}
    </PageContainer>
  );
}
