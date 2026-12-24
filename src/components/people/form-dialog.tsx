"use client";

import * as React from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** A form in a dialog. Escape or a stray click never loses what was typed: with changes, it asks first. */
export function FormDialog({ title, values, className, onClose, children }: { title: string; values: unknown; className: string; onClose: () => void; children: React.ReactNode }) {
  const now = JSON.stringify(values);
  const [initial] = React.useState(now);
  const [asking, setAsking] = React.useState(false);
  return (
    <>
      <Dialog open onOpenChange={(open) => (open ? undefined : now === initial ? onClose() : setAsking(true))}>
        <DialogContent aria-describedby={undefined} className={className}>
          <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
          {children}
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={asking} onOpenChange={setAsking} title="Discard your changes?" description="What you typed here has not been saved." confirmLabel="Discard" cancelLabel="Keep editing" tone="danger" onConfirm={onClose} />
    </>
  );
}
