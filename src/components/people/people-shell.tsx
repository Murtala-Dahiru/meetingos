"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Combine, Download, Handshake, MoreHorizontal, Tags, Upload, UserPlus } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { ContactFormDialog } from "./contact-form-dialog";
import { ExportDialog } from "./export-dialog";
import { TagManager } from "./tags";

export const PEOPLE_TABS = [
  { id: "overview", label: "Overview", href: "/people" },
  { id: "directory", label: "All People", href: "/people?tab=directory" },
  { id: "organizations", label: "Organizations", href: "/people?tab=organizations" },
  { id: "follow-ups", label: "Follow-ups", href: "/people?tab=follow-ups" },
] as const;
export type PeopleTab = (typeof PEOPLE_TABS)[number]["id"];

/** Title, actions and the four sections. Each section is its own address, so Back works. */
export function PeopleShell({ tab, action, children }: { tab: PeopleTab; action?: React.ReactNode; children: React.ReactNode }) {
  const router = useRouter();
  const [dialog, setDialog] = React.useState<"contact" | "tags" | "export" | null>(null);
  const close = () => setDialog(null);

  return (
    <PageContainer>
      <PageHeader
        title="People"
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="outline" aria-label="More actions">
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={() => router.push("/people/import")}>
                  <Upload aria-hidden="true" /> Import people
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog("export")}>
                  <Download aria-hidden="true" /> Export people
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => router.push("/people/invitations")}>
                  <Handshake aria-hidden="true" /> Invitations
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog("tags")}>
                  <Tags aria-hidden="true" /> Manage tags
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => router.push("/people/duplicates")}>
                  <Combine aria-hidden="true" /> Duplicates and merges
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {action ?? (
              <Button size="sm" onClick={() => setDialog("contact")}>
                <UserPlus aria-hidden="true" />
                New person
              </Button>
            )}
          </>
        }
      />
      <nav aria-label="People sections" className="-mx-4 mt-3 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
        <ul className="flex min-w-max gap-5 border-b">
          {PEOPLE_TABS.map((item) => (
            <li key={item.id}>
              <Link
                href={item.href}
                aria-current={item.id === tab ? "page" : undefined}
                className={cn(
                  "relative -mb-px block whitespace-nowrap pb-2.5 pt-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60",
                  item.id === tab ? "text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-5">{children}</div>
      {dialog === "contact" ? <ContactFormDialog onClose={close} onSaved={(id) => router.push(`/people/${id}`)} /> : null}
      {dialog === "tags" ? <TagManager onClose={close} /> : null}
      {dialog === "export" ? <ExportDialog onClose={close} /> : null}
    </PageContainer>
  );
}
