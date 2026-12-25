"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MonitorSmartphone } from "lucide-react";
import { request } from "@/components/settings/client";
import { orgApi } from "@/components/settings/org-api";
import { SettingsLink, SettingsPage, SettingsRow, SettingsSection } from "@/components/settings/ui";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { LocalTime } from "@/components/ui/local-time";
import { useToast } from "@/components/ui/toast";
import { useAccount, type OrgSummary } from "@/lib/account-context";
import { beforeSignOut } from "@/lib/communicate/before-sign-out";
import type { Leaving } from "@/lib/server/settings/account";
import type { HistoryEntry, SessionView } from "@/lib/server/settings/security";
import { validatePassword } from "@/lib/validation";

const link = "font-medium text-brand-700 underline-offset-4 hover:underline";
const when: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" };
type Errors = Record<string, string | undefined>;

async function leave() {
  await beforeSignOut();
  await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => undefined);
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load drops everything the page still holds of the account
  window.location.assign("/sign-in");
}

/** A form that asks for the password before something sensitive happens. */
function PasswordField({ error, label = "Your password", id }: { error?: string; label?: string; id: string }) {
  return <Field label={label} htmlFor={id} error={error}><Input name="password" type="password" autoComplete="current-password" maxLength={200} /></Field>;
}
const passwordOf = (event: React.FormEvent<HTMLFormElement>) => String(new FormData(event.currentTarget).get("password") ?? "");

/* ─── Account ───────────────────────────────────────────────────────────── */

export function AccountSettings({ email, verified, pending, changed, memberships }: { email: string; verified: boolean; pending: string | null; changed: boolean; memberships: OrgSummary[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const me = useAccount();
  const [editing, setEditing] = React.useState(false);
  const [waiting, setWaiting] = React.useState(pending);
  const [leaving, setLeaving] = React.useState<OrgSummary | null>(null);
  const [busy, setBusy] = React.useState(false);
  async function leaveOrganization() {
    setBusy(true);
    const result = await orgApi(`/api/orgs/${leaving!.organizationId}/members/${me!.id}`, { method: "DELETE" });
    setBusy(false);
    setLeaving(null);
    if (!result.ok) return toast({ title: "You're still in", description: result.message, variant: "danger" });
    toast({ title: `You left ${leaving!.name}`, variant: "success" });
    router.refresh();
  }
  return (
    <SettingsPage title="Account" description="What you sign in with, and where you belong.">
      <SettingsSection title="Sign-in">
        <SettingsRow id="email" title="Email address" description={<><span className="break-all text-foreground">{email}</span>{waiting ? <span className="mt-1 block">Waiting for {waiting} to be confirmed. Open the link in the email we sent. Until then, nothing changes.</span> : changed ? <span className="mt-1 block">If you opened both links, your new address is shown here.</span> : verified ? null : <span className="mt-1 block">Invitations sent to this address open once it is confirmed.</span>}</>}>
          <Badge variant={verified ? "success" : "warning"}>{verified ? "Confirmed" : "Not confirmed"}</Badge>
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>Change</Button>
        </SettingsRow>
        <SettingsLink title="Password and two-step verification" href="/settings/security" />
      </SettingsSection>
      <SettingsSection id="organizations" title="Your organizations" description="Switch between them with the name at the top left.">
        {memberships.map((item) => (
          <SettingsRow key={item.organizationId} title={item.name} wrap={false} description={item.personal ? "Only you" : { owner: "You're an owner", admin: "You're an admin", member: "You're a member" }[item.role]}>
            {item.organizationId === me?.activeOrganization.organizationId ? <Badge>Open now</Badge> : null}
            {item.personal ? null : <Button type="button" size="sm" variant="ghost" aria-label={`Leave ${item.name}`} onClick={() => setLeaving(item)}>Leave</Button>}
          </SettingsRow>
        ))}
      </SettingsSection>
      <SettingsSection title="Leaving">
        <SettingsRow id="sign-out" title="Sign out" description="On this device only."><Button type="button" size="sm" variant="outline" onClick={() => void leave()}>Sign out</Button></SettingsRow>
        <SettingsLink id="delete" title="Delete account" description="With everything that belongs to you." href="/settings/privacy#erase" />
      </SettingsSection>
      {editing ? <EmailDialog onClose={() => setEditing(false)} onSent={(address) => { setWaiting(address); setEditing(false); if (!address) router.refresh(); }} /> : null}
      <ConfirmDialog open={leaving !== null} onOpenChange={(open) => !open && setLeaving(null)} tone="danger" loading={busy} title={`Leave ${leaving?.name}?`} description="You lose access to its meetings, channels and shared contacts at once. Somebody there has to invite you again." confirmLabel="Leave" onConfirm={() => void leaveOrganization()} />
    </SettingsPage>
  );
}

function EmailDialog({ onClose, onSent }: { onClose: () => void; onSent: (address: string | null) => void }) {
  const [errors, setErrors] = React.useState<Errors>({});
  const [busy, setBusy] = React.useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    const password = passwordOf(event);
    setBusy(true);
    const result = await request<{ pending: string | null }>("/api/account/email", "POST", { email, password });
    setBusy(false);
    if (result.ok) onSent(result.pending);
    else setErrors({ [result.field ?? "form"]: result.message });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Change your email address</DialogTitle><DialogDescription>We send a link to the new address, and to the old one if this server asks both. The address changes only after they were opened.</DialogDescription></DialogHeader>
        <form noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
          <Field label="New email address" htmlFor="new-email" error={errors.email}><Input name="email" type="email" autoComplete="email" autoFocus /></Field>
          <PasswordField id="email-password" error={errors.current} />
          {errors.form ? <p role="alert" className="text-[13px] text-danger-700">{errors.form}</p> : null}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Send the link</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ─── Security ──────────────────────────────────────────────────────────── */

export function SecuritySettings({ twoStep, sessions, history }: { twoStep: boolean; sessions: SessionView[]; history: HistoryEntry[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const [dialog, setDialog] = React.useState<"password" | "on" | "off" | null>(null);
  const [ending, setEnding] = React.useState<string | null>(null);
  const others = sessions.filter((session) => !session.current);
  async function end(body: { id: string } | { others: true }, key: string, done: string) {
    setEnding(key);
    const result = await request("/api/account/sessions", "DELETE", body);
    setEnding(null);
    toast(result.ok ? { title: done, variant: "success" } : { title: "Not signed out", description: result.message, variant: "danger" });
    router.refresh();
  }
  const close = (saved?: string) => {
    setDialog(null);
    if (!saved) return;
    toast({ title: saved, variant: "success" });
    router.refresh();
  };
  return (
    <SettingsPage title="Security" description="How you sign in, and where you're signed in now.">
      <SettingsSection title="Signing in">
        <SettingsRow id="password" title="Password" description="Changing it signs out all your other devices."><Button type="button" size="sm" variant="outline" onClick={() => setDialog("password")}>Change</Button></SettingsRow>
        <SettingsRow id="two-step" title={<>Two-step verification <Badge variant={twoStep ? "success" : undefined} className="ml-1.5">{twoStep ? "On" : "Off"}</Badge></>} description={twoStep ? "Signing in needs your password and a code from your authenticator app." : "Ask for a code from an authenticator app as well, so a stolen password isn't enough."}>
          <Button type="button" size="sm" variant={twoStep ? "ghost" : "outline"} onClick={() => setDialog(twoStep ? "off" : "on")}>{twoStep ? "Switch off" : "Set up"}</Button>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection id="sessions" title="Where you're signed in" action={others.length > 0 ? <Button type="button" size="sm" variant="outline" loading={ending === "all"} onClick={() => void end({ others: true }, "all", "All other devices are signed out")}>Sign out all others</Button> : undefined}>
        <ul className="divide-y">{sessions.map((session) => (
          <li key={session.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <MonitorSmartphone className="size-[18px] shrink-0 text-muted-foreground" strokeWidth={1.8} aria-hidden="true" />
            <div className="min-w-0 flex-1 basis-44"><p className="text-body font-medium">{session.device}{session.current ? <Badge variant="success" className="ml-2">This device</Badge> : null}</p><p className="text-[13px] text-muted-foreground">Signed in <LocalTime iso={session.signedInAt} options={when} />{session.current ? null : <>, last used <LocalTime iso={session.lastSeenAt} options={when} /></>}</p></div>
            {session.current ? null : <Button type="button" size="sm" variant="ghost" loading={ending === session.id} aria-label={`Sign out ${session.device}`} onClick={() => void end({ id: session.id }, session.id, "Signed out")}>Sign out</Button>}
          </li>
        ))}</ul>
      </SettingsSection>
      <SettingsSection id="history" title="Recent security activity">
        {history.length === 0 ? <p className="py-4 text-body text-muted-foreground">Nothing yet.</p> : <ul className="divide-y">{history.map((entry) => <li key={entry.id} className="flex flex-wrap items-baseline justify-between gap-x-6 py-2.5"><p className="text-body">{entry.what}{entry.device ? <span className="text-muted-foreground">, {entry.device}</span> : null}{entry.failed ? <Badge variant="warning" className="ml-2">Failed</Badge> : null}</p><p className="text-[13px] text-muted-foreground"><LocalTime iso={entry.at} options={when} /></p></li>)}</ul>}
      </SettingsSection>
      <SettingsSection id="security-notices" title="Security notifications" description="You're always told about a new kind of device, a changed password and two-step verification. That can't be switched off.">
        <SettingsLink title="Connected services" description="What Gmail, Outlook, Zoom and others may do, and how to end it." href="/settings/integrations" />
      </SettingsSection>
      {dialog === "password" ? <PasswordDialog onClose={close} /> : dialog === "on" ? <TwoStepDialog onClose={close} /> : dialog === "off" ? <StopTwoStepDialog onClose={close} /> : null}
    </SettingsPage>
  );
}

function PasswordDialog({ onClose }: { onClose: (saved?: string) => void }) {
  const [errors, setErrors] = React.useState<Errors>({});
  const [busy, setBusy] = React.useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const current = String(data.get("password"));
    const next = String(data.get("next"));
    const problem = { current: current ? undefined : "Enter your current password.", next: validatePassword(next) ?? undefined, again: next === String(data.get("again")) ? undefined : "The two don't match." };
    setErrors(problem);
    if (Object.values(problem).some(Boolean)) return;
    setBusy(true);
    const result = await request("/api/account/password", "POST", { current, next });
    setBusy(false);
    if (result.ok) onClose("Password changed");
    else setErrors({ [result.field ?? "form"]: result.message });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Change your password</DialogTitle><DialogDescription>At least 8 characters with a letter and a number.</DialogDescription></DialogHeader>
        <form noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
          <PasswordField id="current-password" label="Current password" error={errors.current} />
          <Field label="New password" htmlFor="next-password" error={errors.next}><Input name="next" type="password" autoComplete="new-password" maxLength={200} /></Field>
          <Field label="New password again" htmlFor="again-password" error={errors.again}><Input name="again" type="password" autoComplete="new-password" maxLength={200} /></Field>
          {errors.form ? <p role="alert" className="text-[13px] text-danger-700">{errors.form}</p> : null}
          <DialogFooter><Link href="/forgot-password" className={buttonVariants({ variant: "ghost", className: "sm:mr-auto" })}>Forgot it?</Link><Button type="submit" loading={busy}>Change password</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TwoStepDialog({ onClose }: { onClose: (saved?: string) => void }) {
  const [key, setKey] = React.useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [errors, setErrors] = React.useState<Errors>({});
  const [busy, setBusy] = React.useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code") ?? "").replace(/\s/g, "");
    const password = passwordOf(event);
    setBusy(true);
    setErrors({});
    if (!key) {
      const started = await request<{ factorId: string; qr: string; secret: string }>("/api/account/two-step", "POST", { step: "start", password });
      setBusy(false);
      if (started.ok) setKey(started);
      else setErrors({ [started.field ?? "form"]: started.message });
      return;
    }
    const done = await request("/api/account/two-step", "POST", { step: "finish", factorId: key.factorId, code });
    setBusy(false);
    if (done.ok) onClose("Two-step verification is on");
    else setErrors({ code: done.message });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100svh-2rem)] max-w-md overflow-y-auto">
        <DialogHeader><DialogTitle>Set up two-step verification</DialogTitle><DialogDescription>{key ? "Scan this with an authenticator app, like Google Authenticator or 1Password, and enter the code it shows." : "First confirm that it's you."}</DialogDescription></DialogHeader>
        <form noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
          {key ? (
            <>
              <Image src={key.qr} alt="QR code for your authenticator app" width={184} height={184} unoptimized className="mx-auto rounded-xl bg-white p-2" />
              <p className="text-[13px] leading-5 text-muted-foreground">Can&apos;t scan? Enter this key by hand: <code className="select-all break-all font-medium text-foreground">{key.secret}</code></p>
              <Field label="Code from the app" htmlFor="two-step-code" error={errors.code}><Input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus /></Field>
              <p className="rounded-lg bg-warning-50 px-3 py-2.5 text-[13px] leading-5 text-warning-700">There are no recovery codes. Keep a second copy of the key, for example in a password manager. Without your app you can&apos;t get in by yourself.</p>
            </>
          ) : <PasswordField id="two-step-password" error={errors.current} />}
          {errors.form ? <p role="alert" className="text-[13px] text-danger-700">{errors.form}</p> : null}
          <DialogFooter><Button type="button" variant="outline" onClick={() => onClose()}>Cancel</Button><Button type="submit" loading={busy}>{key ? "Switch on" : "Continue"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StopTwoStepDialog({ onClose }: { onClose: (saved?: string) => void }) {
  const [errors, setErrors] = React.useState<Errors>({});
  const [busy, setBusy] = React.useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = passwordOf(event);
    setBusy(true);
    const result = await request("/api/account/two-step", "POST", { step: "stop", password });
    setBusy(false);
    if (result.ok) onClose("Two-step verification is off");
    else setErrors({ [result.field ?? "form"]: result.message });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Switch off two-step verification?</DialogTitle><DialogDescription>From then on, your password alone is enough to get into your account.</DialogDescription></DialogHeader>
        <form noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
          <PasswordField id="stop-password" error={errors.current ?? errors.form} />
          <DialogFooter><Button type="button" variant="outline" onClick={() => onClose()}>Keep it on</Button><Button type="submit" variant="destructive" loading={busy}>Switch off</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ─── Privacy and data ──────────────────────────────────────────────────── */

export function DataSettings({ email, leaving }: { email: string; leaving: Leaving }) {
  const [exporting, setExporting] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  async function download() {
    setExporting(true);
    setProblem(null);
    const response = await fetch("/api/account/export").catch(() => null);
    if (response?.ok) {
      const url = URL.createObjectURL(await response.blob());
      Object.assign(document.createElement("a"), { href: url, download: `meetingos-${new Date().toISOString().slice(0, 10)}.json` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } else setProblem(((await response?.json().catch(() => null)) as { message?: string } | null)?.message ?? "Your data couldn't be put together. Try again in a moment.");
    setExporting(false);
  }
  const blocked = leaving.blocking.length > 0;
  return (
    <>
      <SettingsSection id="export" title="Download your data">
        <SettingsRow title="One file with what you made" description={<>Profile, settings, contacts, notes, follow-ups, events, meetings, messages you wrote and Copilot conversations, as JSON. Passwords and access keys are never in it.{problem ? <span role="alert" className="mt-1 block text-danger-700">{problem}</span> : null}</>}><Button type="button" size="sm" variant="outline" loading={exporting} onClick={() => void download()}>{exporting ? "Putting it together…" : "Download"}</Button></SettingsRow>
      </SettingsSection>
      <SettingsSection id="erase" title="Delete your account" description="For good. Nobody can bring it back.">
        <SettingsRow title="Delete account" description={blocked ? <>You&apos;re the only owner of {leaving.blocking.map((org) => org.name).join(", ")}. <Link href="/settings/members" className={link}>Make someone else an owner</Link> or delete it first.</> : <>Your meetings, contacts, settings and connections go, and so do {leaving.ending.map((org) => org.name).join(", ") || "your workspaces"}. Messages you sent to others may stay with them.</>}>
          <Button type="button" size="sm" variant="destructive" disabled={blocked} onClick={() => setDeleting(true)}>Delete account</Button>
        </SettingsRow>
      </SettingsSection>
      {deleting ? <DeleteDialog email={email} onClose={() => setDeleting(false)} /> : null}
    </>
  );
}

function DeleteDialog({ email, onClose }: { email: string; onClose: () => void }) {
  const [errors, setErrors] = React.useState<Errors>({});
  const [busy, setBusy] = React.useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const confirm = String(new FormData(event.currentTarget).get("confirm") ?? "");
    const password = passwordOf(event);
    setBusy(true);
    const result = await request("/api/account", "DELETE", { password, confirm });
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load drops everything the page still holds of the account
    if (result.ok) return window.location.assign("/");
    setBusy(false);
    setErrors({ [result.field ?? "form"]: result.message });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Delete your account for good?</DialogTitle><DialogDescription>Download your data first if you may want it again.</DialogDescription></DialogHeader>
        <form noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
          <Field label={`Type ${email} to confirm`} htmlFor="delete-confirm" error={errors.confirm}><Input name="confirm" autoComplete="off" autoCapitalize="none" spellCheck={false} /></Field>
          <PasswordField id="delete-password" error={errors.current} />
          {errors.form ? <p role="alert" className="text-[13px] text-danger-700">{errors.form}</p> : null}
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Keep my account</Button><Button type="submit" variant="destructive" loading={busy}>Delete account</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
