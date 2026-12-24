"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SwitchRow } from "@/components/ui/switch";
import type { EventScope } from "@/lib/server/calendar/operations";
import { cn } from "@/lib/utils";

export interface ChangeQuestion {
  title: string;
  description?: string;
  /** Ask which dates of a series are meant. */
  scopes?: { singleAllowed: boolean };
  /** Number of invited guests who could be told. */
  notify?: { count: number; possible: boolean };
  confirmLabel: string;
  tone?: "default" | "danger";
  onConfirm: (choice: { scope: EventScope; notify: boolean }) => void;
}

const SCOPES: { value: EventScope; label: string; hint: string }[] = [
  { value: "single", label: "This event", hint: "Only this date" },
  { value: "series", label: "This and following events", hint: "Earlier dates stay as they are" },
  { value: "all", label: "All events", hint: "Every date of the series" },
];

/** Asked before anything that reaches a series, or other people. */
export function ChangeDialog({ question, loading, onClose }: { question: ChangeQuestion; loading: boolean; onClose: () => void }) {
  const [scope, setScope] = React.useState<EventScope>(question.scopes ? (question.scopes.singleAllowed ? "single" : "all") : "all");
  const [notify, setNotify] = React.useState(Boolean(question.notify?.possible));
  const name = React.useId();
  return (
    <Dialog open onOpenChange={(open) => (!open && !loading ? onClose() : undefined)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{question.title}</DialogTitle>
          {question.description ? <DialogDescription>{question.description}</DialogDescription> : <DialogDescription className="sr-only">Confirm the change.</DialogDescription>}
        </DialogHeader>
        {question.scopes ? (
          <fieldset>
            <legend className="sr-only">Which events</legend>
            <div className="divide-y rounded-lg border">
              {SCOPES.map((option) => {
                const disabled = option.value === "single" && !question.scopes!.singleAllowed;
                return (
                  <label key={option.value} className={cn("flex items-start gap-3 px-3 py-2.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500/60", disabled ? "opacity-55" : "cursor-pointer")}>
                    <input type="radio" name={name} value={option.value} checked={scope === option.value} disabled={disabled} onChange={() => setScope(option.value)} className="mt-1 accent-[var(--color-ink)]" />
                    <span>
                      <span className="block text-body font-medium">{option.label}</span>
                      <span className="block text-caption text-muted-foreground">{disabled ? "Guests, repeat and reminders belong to the whole series" : option.hint}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ) : null}
        {question.notify ? (
          <SwitchRow
            id={`${name}-notify`}
            title={`Tell ${question.notify.count === 1 ? "the guest" : `${question.notify.count} guests`}`}
            description={question.notify.possible ? "They get an updated invitation." : "Connect a mailbox in Inbox to send updates. Guests won't be told."}
            checked={notify}
            disabled={!question.notify.possible}
            onCheckedChange={setNotify}
          />
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            Go back
          </Button>
          <Button variant={question.tone === "danger" ? "destructive" : "primary"} loading={loading} onClick={() => question.onConfirm({ scope, notify })}>
            {question.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
