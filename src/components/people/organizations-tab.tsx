"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OrganizationFormDialog } from "./organization-form-dialog";
import { OrganizationsDirectory } from "./organizations-directory";
import type { myOrganizations } from "@/lib/server/people/teams";
import { cn } from "@/lib/utils";
import { PeopleShell } from "./people-shell";
import { linkClass, OrgMark, Section } from "./shared";

export function OrganizationsTab({ result, workplaces }: React.ComponentProps<typeof OrganizationsDirectory> & { workplaces: Awaited<ReturnType<typeof myOrganizations>> }) {
  const router = useRouter();
  const [adding, setAdding] = React.useState(false);
  return (
    <PeopleShell tab="organizations" action={<Button size="sm" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> New organization</Button>}>
      {workplaces.length > 0 ? (
        <Section title="Where you work" className="mb-9">
          <ul className="divide-y">
            {workplaces.map((item) => (
              <li key={item.id} className="relative flex items-center gap-3 px-2 py-3 transition-colors hover:bg-surface">
                <OrgMark name={item.name} />
                <div className="min-w-0 flex-1">
                  <Link href={`/people/workspace/${item.id}`} className={cn("block truncate text-body after:absolute after:inset-0", linkClass)}>{item.name}</Link>
                  <p className="truncate text-caption text-muted-foreground">{[item.title, item.role === "member" ? null : item.role === "owner" ? "Owner" : "Admin"].filter(Boolean).join(", ") || "Member"}</p>
                </div>
                <span className="shrink-0 text-right text-[13px] tabular-nums text-muted-foreground">{item.people} {item.people === 1 ? "person" : "people"}{item.teams ? <span className="block text-caption">{item.teams} {item.teams === 1 ? "team" : "teams"}</span> : null}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title="Organizations of your contacts"><div className="pt-4"><OrganizationsDirectory result={result} /></div></Section>
      {adding ? <OrganizationFormDialog onClose={() => setAdding(false)} onSaved={(id) => router.push(`/people/org/${id}`)} /> : null}
    </PeopleShell>
  );
}
