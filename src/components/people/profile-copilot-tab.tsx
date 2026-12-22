"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CopilotChat } from "@/components/intelligence/copilot-chat";
import type { ContactProfile } from "@/lib/server/people/profile";

/**
 * Contact Copilot tab (Part 11) — the Phase 6 assistant scoped to this
 * person: ask about shared history, draft follow-ups, prepare for the next
 * meeting. Answers come from the same grounded retrieval pipeline with
 * citations; the prep brief uses the relationship briefing (identity-set
 * matched, source-grounded). No speculative personality profiles — the UI
 * says so.
 */
export function ProfileCopilotTab({ profile }: { profile: ContactProfile }) {
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const [brief, setBrief] = React.useState<string | null>(null);
  const [briefBusy, setBriefBusy] = React.useState(false);
  const [briefMessage, setBriefMessage] = React.useState<string | null>(null);

  async function generateBrief() {
    if (briefBusy) return;
    setBriefBusy(true);
    setBriefMessage(null);
    try {
      const data = await fetch("/api/ai/people/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId: profile.contact.id }),
      }).then((r) => r.json());
      if (!data.ok) {
        setBriefMessage(data.message ?? "The brief couldn't be generated.");
        return;
      }
      setBrief(data.briefing);
      setBriefMessage(data.message ?? null);
    } catch {
      setBriefMessage("The request was interrupted. Please try again.");
    } finally {
      setBriefBusy(false);
    }
  }

  const suggestions = [
    `Summarize my recent interactions with ${profile.contact.name}`,
    `What commitments remain with ${profile.contact.name}?`,
    `What did we decide in our last meeting?`,
    `Draft a professional follow-up to ${profile.contact.name}`,
    `What should I prepare before our next meeting?`,
    `What is our next scheduled meeting?`,
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      {/* Copilot chat — same engine, people context */}
      <Card className="flex min-h-[480px] flex-col">
        <CardContent className="flex min-h-0 flex-1 flex-col pt-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Sparkles className="size-4 text-brand-500" aria-hidden="true" />
            Ask about {profile.contact.name}
          </h2>
          <p className="mt-1 text-xs text-subtle-foreground">
            Grounded in the meetings, threads and actions you can already see — answers cite their sources.
          </p>
          <div className="mt-4 min-h-0 flex-1">
            <CopilotChat
              context={{ contextType: "people", contextId: profile.contact.id, label: profile.contact.name }}
              conversationId={conversationId}
              onConversationIdChange={setConversationId}
              compact
              suggestions={suggestions}
            />
          </div>
        </CardContent>
      </Card>

      {/* Prep brief */}
      <div className="space-y-4">
        <Card>
          <CardContent className="pt-5">
            <h2 className="text-sm font-semibold text-foreground">Relationship prep brief</h2>
            <p className="mt-1 text-xs text-subtle-foreground">
              Who they are, recent interactions, open commitments, upcoming events — assembled from your records before you
              meet.
            </p>
            {brief ? (
              <div className="mt-3 rounded-lg border bg-surface px-3.5 py-3">
                <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">{brief}</p>
              </div>
            ) : briefMessage ? (
              <p className="mt-3 text-sm text-muted-foreground">{briefMessage}</p>
            ) : null}
            <Button size="sm" variant={brief ? "outline" : "primary"} className="mt-3" onClick={() => void generateBrief()} disabled={briefBusy}>
              <Sparkles aria-hidden="true" />
              {briefBusy ? "Reading your history…" : brief ? "Regenerate" : "Generate brief"}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <h2 className="text-sm font-semibold text-foreground">What the Copilot will not do</h2>
            <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-muted-foreground">
              <li>• Invent relationship history — every claim traces to a record you can open.</li>
              <li>• Speculate about personality, intentions or emotions.</li>
              <li>• Use private notes from meetings you cannot access.</li>
              <li>• Contact anyone — drafts are drafts until you send them from the Inbox.</li>
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
