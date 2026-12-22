"use client";

import * as React from "react";
import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CopilotChat } from "@/components/intelligence/copilot-chat";

/**
 * AI command bar — the Phase 6 Copilot surfaced from Home. Opens from the
 * header pill or the "/" key, prefills suggested questions, and answers
 * grounded in the user's authorized records with citations. No separate AI
 * backend: this is the same /api/ai/copilot stream the Intelligence module
 * uses, with home context.
 */

const SUGGESTED = [
  "What should I focus on today?",
  "Prepare me for my next meeting.",
  "Show my overdue commitments.",
  "Summarize important unread messages.",
  "What decisions are awaiting my approval?",
  "Draft a follow-up email to Sarah Chen.",
];

type AskFn = ((question: string) => void) | null;
let askHandler: AskFn = null;

/** Lets any Home surface (quick actions, briefing) open the bar with a question. */
export function onAskMeetingOS(question: string): void {
  askHandler?.(question);
}

export function AICommandBar({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [pendingQuestion, setPendingQuestion] = React.useState<string | null>(null);
  const [conversationId, setConversationId] = React.useState<string | null>(null);

  React.useEffect(() => {
    askHandler = (question: string) => {
      setPendingQuestion(question);
      onOpenChange(true);
    };
    return () => {
      askHandler = null;
    };
  }, [onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex size-6 items-center justify-center rounded-lg border border-brand-200 bg-brand-50 text-brand-600">
              <Sparkles className="size-3.5" aria-hidden="true" />
            </span>
            Ask MeetingOS
          </DialogTitle>
          <DialogDescription>
            Answers grounded in your authorized records — with citations. Proposed actions always need your confirmation.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0">
          <CopilotChat
            context={{ contextType: "home", contextId: null, label: "Home" }}
            conversationId={conversationId}
            onConversationIdChange={setConversationId}
            pendingQuestion={pendingQuestion}
            onPendingQuestionConsumed={() => setPendingQuestion(null)}
            suggestions={SUGGESTED}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Compact trigger used in the Home header. */
export function AICommandTrigger({ onOpen }: { onOpen: () => void }) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onOpen}
      className="h-9 w-full justify-start gap-2 text-muted-foreground sm:w-72"
    >
      <Sparkles className="size-3.5 text-brand-600" aria-hidden="true" />
      Ask MeetingOS anything…
      <kbd className="ml-auto hidden rounded border bg-surface px-1.5 text-[10px] font-medium sm:inline">/</kbd>
    </Button>
  );
}

export { X };
