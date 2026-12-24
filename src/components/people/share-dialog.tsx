"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { CheckboxLabel } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { send } from "./shared";

/** Shares a contact's details with colleagues, one organization at a time. It stays the user's contact. */
export function ShareDialog({ contactId, name, onClose }: { contactId: string; name: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Share {name}</DialogTitle>
          <DialogDescription>Members see the name, addresses, phone, role and website. Your notes, tags, follow-ups and history stay private, and only you can change the contact.</DialogDescription>
        </DialogHeader>
        <ShareList contactId={contactId} />
        <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShareList({ contactId }: { contactId: string }) {
  const [organizations, setOrganizations] = React.useState<{ id: string; name: string; shared: boolean }[] | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    const controller = new AbortController();
    void send<{ organizations: { id: string; name: string; shared: boolean }[] }>(`/api/people/shares?contact=${contactId}`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) setOrganizations(result.organizations);
      else setError(result.message);
    });
    return () => controller.abort();
  }, [contactId]);

  async function change(organizationId: string, shared: boolean) {
    setBusy(organizationId);
    setError(null);
    const result = await send("/api/people/shares", { body: { contactId, organizationId, shared } });
    setBusy(null);
    if (!result.ok) return setError(result.message);
    setOrganizations((list) => list!.map((item) => (item.id === organizationId ? { ...item, shared } : item)));
  }

  return (
    <div className="space-y-3">
      {organizations === null && !error ? <div role="status" aria-label="Loading" className="h-4 w-1/2 animate-pulse rounded bg-surface-strong" /> : null}
      {organizations?.length === 0 ? <p className="text-[13px] text-muted-foreground">You don&apos;t belong to an organization yet.</p> : null}
      {organizations?.map((item) => (
        <CheckboxLabel key={item.id} id={`share-${item.id}`} label={item.name} checked={item.shared} disabled={busy !== null} onCheckedChange={(value) => void change(item.id, value === true)} />
      ))}
      {error ? <p role="alert" className="text-[13px] text-danger-700">{error}</p> : null}
    </div>
  );
}
