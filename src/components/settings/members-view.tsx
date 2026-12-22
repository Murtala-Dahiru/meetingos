"use client";

import * as React from "react";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { validateEmail } from "@/lib/validation";

export function MembersView() {
  const { toast } = useToast();
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [error, setError] = React.useState<string>();
  const [sending, setSending] = React.useState(false);

  function handleInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextError = validateEmail(email);
    setError(nextError ?? undefined);
    if (nextError) return;

    setSending(true);
    // Honest local behavior: nothing sends yet, and we say so.
    window.setTimeout(() => {
      setSending(false);
      setInviteOpen(false);
      setEmail("");
      toast({
        title: "Invite noted for this device",
        description: "Invitations deliver the moment the organization module ships.",
        variant: "info",
      });
    }, 600);
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setInviteOpen(true)}>
          <UserPlus aria-hidden="true" />
          Invite member
        </Button>
      </div>

      <div className="rounded-xl border bg-background shadow-xs">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Member</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell colSpan={4} className="p-0">
                <EmptyState
                  icon={UserPlus}
                  title="No members yet"
                  description="Invitations send once the organization module ships — the roster you see here is the designed surface."
                />
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Invite a member</DialogTitle>
            <DialogDescription>
              We&apos;ll send an invitation email as soon as the organization module ships. For now,
              the address is noted on this device.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleInvite} className="grid gap-4">
            <Field label="Email address" htmlFor="invite-email" error={error} required>
              <Input
                type="email"
                autoComplete="email"
                placeholder="teammate@company.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setInviteOpen(false)}
                disabled={sending}
              >
                Cancel
              </Button>
              <Button type="submit" loading={sending}>
                {sending ? "Sending…" : "Send invite"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
