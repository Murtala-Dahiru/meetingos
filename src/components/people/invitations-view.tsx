"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Handshake, UserPlus } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type { InvitationStatus, InviteOutcome, ReceivedInvitation, SentInvitation } from "@/lib/server/people/invitations";
import { validateEmail } from "@/lib/validation";
import { ConnectDialog, CopyLink, mailText } from "./invite-dialogs";
import { refreshPeople } from "./person-store";
import { Day, linkClass, PersonMark, Quiet, Section, send } from "./shared";

const STATUS: Record<InvitationStatus, { label: string; tone: "neutral" | "success" | "warning" }> = {
  pending: { label: "Waiting", tone: "neutral" },
  "to-confirm": { label: "Check who accepted", tone: "warning" },
  accepted: { label: "Accepted", tone: "success" },
  declined: { label: "Declined", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
  ended: { label: "Disconnected", tone: "neutral" },
};

/** Invitations to connect: those one got, and what became of those one sent. */
export function InvitationsView({ sent, received }: { sent: SentInvitation[]; received: ReceivedInvitation[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [inviting, setInviting] = React.useState(false);
  const [renewed, setRenewed] = React.useState<InviteOutcome | null>(null);

  async function act(key: string, body: Record<string, unknown>, title: string) {
    setBusy(key);
    const result = await send("/api/people/invitations", { body });
    setBusy(null);
    toast(result.ok ? { title, variant: "success" } : { title: "That didn't work", description: result.message, variant: "danger" });
    refreshPeople();
    router.refresh();
  }
  async function resend(item: SentInvitation) {
    setBusy(item.id);
    const result = await send<InviteOutcome>("/api/people/invitations", { body: { action: "resend", id: item.id, send: item.delivery !== "link" } });
    setBusy(null);
    if (!result.ok) return toast({ title: "Couldn't send it again", description: result.message, variant: "danger" });
    if (result.link) setRenewed(result);
    else toast({ title: `${item.name} sees the invitation in MeetingOS again`, variant: "success" });
    router.refresh();
  }

  return (
    <PageContainer>
      <PageHeader title="Invitations" description="Connect with people outside your organization. Both of you have to agree." actions={<Button size="sm" onClick={() => setInviting(true)}><UserPlus aria-hidden="true" /> Invite someone</Button>} />
      <div className="mt-6 max-w-3xl space-y-10">
        {received.length > 0 ? (
          <Section title="For you" action={<span className="text-caption tabular-nums text-muted-foreground">{received.length}</span>}>
            <ul className="divide-y">
              {received.map((item) => (
                <li key={item.id} className="flex flex-wrap items-start gap-x-4 gap-y-3 py-4">
                  <PersonMark name={item.from} />
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="break-words text-body font-medium text-foreground">{item.from}</p>
                    <p className="break-all text-caption text-muted-foreground">{item.fromEmail}, <Day iso={item.createdAt} /></p>
                    {item.message ? <p className="mt-1.5 whitespace-pre-line break-words text-[13px] leading-5 text-foreground">{item.message}</p> : null}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" loading={busy === item.id} disabled={busy !== null} onClick={() => void act(item.id, { action: "answer", id: item.id, accept: true }, `You and ${item.from} are connected`)}>Accept</Button>
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void act(item.id, { action: "answer", id: item.id, accept: false }, "Declined")}>Decline</Button>
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        {sent.length === 0 && received.length === 0 ? (
          <EmptyState icon={Handshake} title="No invitations" description="Invite a client, partner or friend. Once you are connected, you see what each of you shares with connections." actions={<Button size="sm" variant="outline" onClick={() => setInviting(true)}>Invite someone</Button>} />
        ) : (
          <Section title="Sent by you">
            {sent.length === 0 ? <Quiet>None.</Quiet> : (
              <ul className="divide-y">
                {sent.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="flex flex-wrap items-center gap-2 text-body text-foreground">
                        {item.contactId ? <Link href={`/people/${item.contactId}`} className={linkClass}>{item.name || item.email}</Link> : <span className="font-medium">{item.name || item.email}</span>}
                        <Badge size="sm" variant={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>
                      </p>
                      <p className="break-words text-caption text-muted-foreground">
                        {item.email && item.name ? `${item.email}, ` : ""}
                        {item.sentAt ? <>emailed <Day inline iso={item.sentAt} /></> : <>created <Day inline iso={item.createdAt} /></>}
                        {item.status === "pending" ? <>, expires <Day iso={item.expiresAt} /></> : null}
                      </p>
                      {item.status === "to-confirm" && item.acceptedBy ? <p className="mt-1 break-words text-[13px] text-foreground">{item.acceptedBy.name} ({item.acceptedBy.email}) opened your link and accepted. Is this who you invited?</p> : null}
                    </div>
                    <div className="flex gap-2">
                      {item.status === "to-confirm" ? (
                        <>
                          <Button size="sm" loading={busy === item.id} disabled={busy !== null} onClick={() => void act(item.id, { action: "confirm", id: item.id, yes: true }, "Connected")}>Yes, connect</Button>
                          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void act(item.id, { action: "confirm", id: item.id, yes: false }, "Refused. Nothing was shared.")}>No</Button>
                        </>
                      ) : null}
                      {item.status === "pending" || item.status === "expired" ? <Button size="sm" variant="outline" loading={busy === item.id} disabled={busy !== null} onClick={() => void resend(item)}>{item.delivery === "link" ? "New link" : "Send again"}</Button> : null}
                      {item.status === "pending" ? <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(item.id, { action: "withdraw", id: item.id }, "Withdrawn. The link no longer works.")}>Withdraw</Button> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>
      {inviting ? <InviteAnyone onClose={() => setInviting(false)} onDone={() => router.refresh()} /> : null}
      {renewed?.link ? (
        <Dialog open onOpenChange={(open) => (open ? undefined : setRenewed(null))}>
          <DialogContent>
            <DialogHeader><DialogTitle>New invitation link</DialogTitle><DialogDescription>{mailText(renewed.mail, renewed.invitation.email)} The earlier link no longer works.</DialogDescription></DialogHeader>
            <CopyLink link={renewed.link} />
            <DialogFooter><Button onClick={() => setRenewed(null)}>Done</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </PageContainer>
  );
}

/** Name and address first, then the same invitation as everywhere. */
export function InviteAnyone({ onClose, onDone }: { onClose: () => void; onDone?: () => void }) {
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [ready, setReady] = React.useState(false);
  if (ready) return <ConnectDialog person={email.trim()} name={name.trim() || email.trim()} email={email.trim()} onClose={onClose} onDone={onDone} />;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader><DialogTitle>Invite someone to connect</DialogTitle><DialogDescription>They don&apos;t need a MeetingOS account yet.</DialogDescription></DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const problem = validateEmail(email);
            setError(problem);
            if (!problem) setReady(true);
          }}
        >
          <Field label="Email address" htmlFor="invite-email" error={error}><Input type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
          <Field label="Name" htmlFor="invite-name" optional><Input autoComplete="off" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit">Continue</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
