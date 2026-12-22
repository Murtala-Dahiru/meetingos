"use client";

import * as React from "react";
import { Brain, ListChecks, Search, ShieldCheck, Users } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";

const memoryContents = [
  {
    icon: Brain,
    title: "Meeting recaps",
    body: "Every call distilled into what was said, decided, and left open.",
  },
  {
    icon: ListChecks,
    title: "Action items & commitments",
    body: "Who owes what to whom — tracked until it's done.",
  },
  {
    icon: Users,
    title: "Relationship context",
    body: "History and open threads for every person you meet with.",
  },
];

export function MemoryView() {
  const [query, setQuery] = React.useState("");

  return (
    <PageContainer>
      <PageHeader
        title="AI Intelligence & Memory"
        description="A memory that works between your meetings — searchable, honest, and yours."
      />

      <div className="mt-8 max-w-xl">
        <Input
          type="search"
          role="searchbox"
          aria-label="Search memory"
          placeholder="Search recaps, decisions, commitments…"
          leadingIcon={<Search />}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      <div className="mt-6">
        <Card>
          <CardContent className="pt-6">
            {query.trim() ? (
              <EmptyState
                icon={Search}
                title={`No matches for “${query.trim()}”`}
                description="Nothing has been stored in memory yet — recaps, decisions, and commitments arrive with the Meetings and Inbox modules."
              />
            ) : (
              <EmptyState
                icon={Brain}
                title="Memory is empty — for now"
                description="Once you meet, every recap, decision, and commitment lands here automatically: searchable, and carried into your next conversation."
              />
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle>What Memory will hold</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-5 sm:grid-cols-3">
            {memoryContents.map((item) => (
              <div key={item.title}>
                <span className="flex size-9 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
                  <item.icon className="size-4.5" aria-hidden="true" />
                </span>
                <p className="mt-3 text-sm font-medium text-foreground">{item.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 flex items-center gap-2 border-t pt-5 text-xs text-subtle-foreground">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Your conversations and notes are never used to train our models.
          </p>
        </CardContent>
      </Card>
    </PageContainer>
  );
}
