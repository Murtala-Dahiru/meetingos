"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import type { InviteOutcome } from "@/lib/server/people/invitations";
import { refreshPeople } from "./person-store";
import { send } from "./shared";

/** Says what really happened to the mail; the link always works instead. */
export function mailText(mail: InviteOutcome["mail"], email: string | null): string {
  if (mail === "sent") return `Sent to ${email}.`;
  if (mail === "unconfirmed") return "Your mail provider didn't confirm the message. Check your sent mail before sending it again.";
  if (mail === "failed") return "The message couldn't be sent. Send them the link yourself.";
  if (mail === "sample") return "This is a sample mailbox, so nothing was mailed. Send them the link yourself.";
  if (mail === "no-account") return "You have no mailbox connected, so nothing was mailed. Send them the link yourself.";
  return "Send them this link. It works once.";
}

export function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  async function copy() {
    input.current?.select();
    const done = await navigator.clipboard.writeText(link).then(() => true, () => false);
    setCopied(done);
  }
  return (
    <div className="flex gap-2">
      <Input ref={input} readOnly value={link} aria-label="Invitation link" onFocus={(event) => event.target.select()} className="min-w-0 flex-1" />
      <Button variant="outline" onClick={() => void copy()}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {copied ? "Copied" : "Copy"}</Button>
    </div>
  );
}

/** Asks somebody to connect. Both sides have to agree. */
export function ConnectDialog({ person, name, email, onClose, onDone }: { person: string; name: string; email: string | null; onClose: () => void; onDone?: () => void }) {
  const [message, setMessage] = React.useState("");
  const [busy, setBusy] = React.useState<"mail" | "link" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [outcome, setOutcome] = React.useState<InviteOutcome | null>(null);
  async function submit(mail: boolean) {
    setBusy(mail ? "mail" : "link");
    setError(null);
    const result = await send<InviteOutcome>("/api/people/invitations", { body: { action: "invite", ref: person, name, message, send: mail } });
    setBusy(null);
    if (!result.ok) return setError(result.message);
    setOutcome(result);
    refreshPeople();
    onDone?.();
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="z-[60]">
        <DialogHeader>
          <DialogTitle>{outcome ? `${name} is invited` : `Invite ${name} to connect`}</DialogTitle>
          <DialogDescription>
            {outcome ? (outcome.link ? mailText(outcome.mail, outcome.invitation.email) : `${name} sees your invitation in MeetingOS.`) : "Once you are both connected, you see what each of you shares with connections. Your notes and other contacts stay private."}
          </DialogDescription>
        </DialogHeader>
        {outcome ? (outcome.link ? <CopyLink link={outcome.link} /> : null) : (
          <Field label="Message" htmlFor="connect-message" optional>
            <Textarea rows={3} maxLength={500} value={message} onChange={(event) => setMessage(event.target.value)} />
          </Field>
        )}
        {error ? <p role="alert" className="text-[13px] text-danger-700">{error}</p> : null}
        <DialogFooter>
          {outcome ? <Button onClick={onClose}>Done</Button> : email ? (
            <>
              <Button variant="outline" loading={busy === "link"} disabled={busy !== null} onClick={() => void submit(false)}>Create a link</Button>
              <Button loading={busy === "mail"} disabled={busy !== null} onClick={() => void submit(true)}>Email the invitation</Button>
            </>
          ) : <Button loading={busy === "link"} disabled={busy !== null} onClick={() => void submit(false)}>Send invitation</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Membership in an organization, for owners and admins. The link is shown once. */
export function OrgInviteDialog({ org, name, email, onClose }: { org: { id: string; name: string }; name: string; email: string; onClose: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [made, setMade] = React.useState<{ inviteUrl: string; delivery: "sent" | "failed" | "manual" } | null>(null);
  const link = made?.inviteUrl ?? null;
  async function submit() {
    setBusy(true);
    setError(null);
    const result = await send<{ data: { inviteUrl: string; delivery: "sent" | "failed" | "manual" } }>(`/api/orgs/${org.id}/invitations`, { body: { email, role: "member" } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setMade(result.data);
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="z-[60]">
        <DialogHeader>
          <DialogTitle>Invite {name} to {org.name}</DialogTitle>
          <DialogDescription>{made ? (made.delivery === "sent" ? `The invitation was mailed to ${email}. You can also send this link yourself. It works once.` : `${made.delivery === "failed" ? "The invitation couldn't be mailed. " : ""}Send ${name} this link. It works once, for ${email} only.`) : `${name} joins as a member and sees what members of ${org.name} see. The invitation is for ${email}.`}</DialogDescription>
        </DialogHeader>
        {link ? <CopyLink link={link} /> : null}
        {error ? <p role="alert" className="text-[13px] text-danger-700">{error}</p> : null}
        <DialogFooter>
          {link ? <Button onClick={onClose}>Done</Button> : <><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void submit()}>Create invitation</Button></>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
