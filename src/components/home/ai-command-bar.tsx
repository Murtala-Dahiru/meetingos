"use client";

import * as React from "react";
import { CopilotChat } from "@/components/intelligence/copilot-chat";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * Ask MeetingOS from Home, with the "/" key or the button in the header. The
 * same assistant as everywhere else, with Home as its context: it answers from
 * records the person may see and cites them.
 */

const SUGGESTED = [
  "What should I focus on today?",
  "Prepare me for my next meeting.",
  "Show my overdue commitments.",
  "Summarize important unread messages.",
  "What decisions are awaiting my approval?",
];

export function AICommandBar({ onClose }: { onClose: () => void }) {
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[85vh] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Ask MeetingOS</DialogTitle>
          <DialogDescription>Answers come from records you can open, and name them. Anything it proposes waits for your confirmation.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0">
          <CopilotChat
            context={{ contextType: "home", contextId: null, label: "Home" }}
            conversationId={conversationId}
            onConversationIdChange={setConversationId}
            pendingQuestion={null}
            onPendingQuestionConsumed={() => undefined}
            suggestions={SUGGESTED}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
