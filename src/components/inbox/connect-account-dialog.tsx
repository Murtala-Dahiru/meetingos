"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FlaskConical, Mail, MoreHorizontal, RefreshCw, Unplug } from "lucide-react";
import {
  connectDevAccountAction,
  disconnectAccountAction,
  simulateIncomingAction,
  syncNowAction,
  type ActionResult,
} from "@/app/(app)/inbox/actions";
import { PROVIDER_NAMES, RelativeTime, SampleTag } from "@/components/inbox/shared";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import type { ProviderRegistration } from "@/lib/inbox/providers/registry";
import type { AccountView } from "@/lib/inbox/model";

/** Mail accounts: health, sync, reconnect, disconnect, and connecting new ones. */

/** Sends the browser to the provider's own consent page. */
export function useOAuthConnect() {
  const { toast } = useToast();
  const [connecting, setConnecting] = React.useState<string | null>(null);
  async function connect(provider: string, accountId?: string) {
    setConnecting(accountId ?? provider);
    const response = await fetch(`/api/inbox/oauth/${provider}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(accountId ? { accountId } : {}),
    }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { ok?: boolean; url?: string; message?: string } | null;
    if (body?.ok && body.url) {
      window.location.assign(body.url);
      return;
    }
    setConnecting(null);
    toast({ title: "Couldn't start connecting", description: body?.message ?? "Check your connection and try again.", variant: "danger" });
  }
  return { connect, connecting };
}

export function AccountsPanel({ accounts, providers }: { accounts: AccountView[]; providers: ProviderRegistration[] }) {
  return (
    <div className="space-y-6">
      {accounts.length > 0 ? (
        <section aria-label="Connected">
          <h3 className="text-[13px] font-semibold text-foreground">Connected</h3>
          <ul className="mt-1.5 divide-y divide-border border-y border-border">
            {accounts.map((account) => (
              <AccountRow key={account.id} account={account} />
            ))}
          </ul>
        </section>
      ) : null}
      <ProviderList providers={providers} hasSample={accounts.some((account) => account.isDevelopment)} heading={accounts.length > 0 ? "Add another" : undefined} />
    </div>
  );
}

export function ProviderList({ providers, hasSample, heading }: { providers: ProviderRegistration[]; hasSample: boolean; heading?: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const { connect, connecting } = useOAuthConnect();
  const [adding, setAdding] = React.useState(false);

  async function addSample() {
    setAdding(true);
    const result = await connectDevAccountAction().catch(() => ({ ok: false, message: "Check your connection and try again." }));
    setAdding(false);
    if (!result.ok) return toast({ title: "Couldn't add the sample mailbox", description: result.message, variant: "danger" });
    toast({ title: "Sample mailbox added", variant: "success" });
    router.refresh();
  }

  return (
    <section aria-label={heading ?? "Mail providers"}>
      {heading ? <h3 className="text-[13px] font-semibold text-foreground">{heading}</h3> : null}
      <ul className="mt-1.5 divide-y divide-border border-y border-border">
        {providers
          .filter((provider) => !(provider.isDevelopment && hasSample))
          .map((provider) => {
            const Icon = provider.iconId === "flask-conical" ? FlaskConical : Mail;
            const blocked = provider.availability === "blocked";
            return (
              <li key={provider.id} className="flex items-start gap-3 py-3.5">
                <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-body font-medium text-foreground">{provider.name}</p>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">{blocked ? provider.blockedReason : provider.description}</p>
                  {!blocked && provider.permissions.length > 0 ? (
                    <p className="mt-1 text-caption text-subtle-foreground">
                      You&apos;ll be asked to allow: {provider.permissions.map((text) => text.charAt(0).toLowerCase() + text.slice(1)).join("; ")}.
                    </p>
                  ) : null}
                </div>
                {blocked ? null : (
                  <Button
                    variant="outline"
                    size="sm"
                    className="max-md:h-10"
                    loading={provider.isDevelopment ? adding : connecting === provider.id}
                    disabled={connecting !== null}
                    onClick={() => (provider.isDevelopment ? void addSample() : void connect(provider.id))}
                  >
                    {provider.isDevelopment ? "Add" : "Connect"}
                  </Button>
                )}
              </li>
            );
          })}
      </ul>
    </section>
  );
}

function AccountRow({ account }: { account: AccountView }) {
  const router = useRouter();
  const { toast } = useToast();
  const { connect, connecting } = useOAuthConnect();
  const [pending, startTransition] = React.useTransition();
  const [confirming, setConfirming] = React.useState(false);
  const broken = account.status === "needs-reconnect";

  const run = (action: () => Promise<ActionResult<unknown>>, success: string) =>
    startTransition(async () => {
      const result = await action().catch(() => ({ ok: false, message: "Check your connection and try again." }) as ActionResult);
      toast(
        result.ok
          ? { title: result.message ?? success, variant: "success" }
          : { title: "That didn't work", description: result.message, variant: "danger" },
      );
      router.refresh();
    });

  return (
    <li className="flex items-center gap-3 py-3" aria-busy={pending}>
      <Avatar name={account.emailAddress} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <span className="truncate text-body font-medium text-foreground">{account.emailAddress}</span>
          {account.isDevelopment ? <SampleTag /> : null}
        </p>
        <p className="text-caption text-subtle-foreground">
          {PROVIDER_NAMES[account.provider]},{" "}
          {broken ? (
            <span className="font-medium text-danger-700">needs to be reconnected</span>
          ) : account.status === "error" ? (
            <span className="font-medium text-danger-700">{account.lastSyncError ?? "couldn't be updated"}</span>
          ) : account.isImporting ? (
            "importing mail"
          ) : account.lastSyncAt ? (
            <>
              updated <RelativeTime iso={account.lastSyncAt} />
            </>
          ) : (
            "not updated yet"
          )}
        </p>
      </div>
      {broken && !account.isDevelopment ? (
        <Button size="sm" className="max-md:h-10" loading={connecting !== null} onClick={() => void connect(account.provider, account.id)}>
          Reconnect
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="max-md:size-10" loading={pending} aria-label={`Options for ${account.emailAddress}`}>
            {pending ? null : <MoreHorizontal aria-hidden="true" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {broken ? null : (
            <DropdownMenuItem onSelect={() => run(() => syncNowAction(account.id), "Mailbox updated")}>
              <RefreshCw aria-hidden="true" />
              Check for new mail
            </DropdownMenuItem>
          )}
          {account.isDevelopment ? (
            <DropdownMenuItem onSelect={() => run(() => simulateIncomingAction(account.id), "A sample message arrived")}>
              <FlaskConical aria-hidden="true" />
              Add a sample message
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
            <Unplug aria-hidden="true" />
            Disconnect
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        tone="danger"
        title={`Disconnect ${account.emailAddress}?`}
        description="Its messages, drafts and scheduled messages are removed from MeetingOS. Nothing is deleted from the mailbox itself."
        confirmLabel="Disconnect"
        onConfirm={() => {
          setConfirming(false);
          run(() => disconnectAccountAction(account.id), "Account disconnected");
        }}
      />
    </li>
  );
}

export function ConnectAccountDialog({
  onClose,
  accounts,
  providers,
}: {
  onClose: () => void;
  accounts: AccountView[];
  providers: ProviderRegistration[];
}) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Mail accounts</DialogTitle>
          <DialogDescription>You sign in on the provider&apos;s own page. Your mail stays visible only to you, not to your workspace.</DialogDescription>
        </DialogHeader>
        <AccountsPanel accounts={accounts} providers={providers} />
      </DialogContent>
    </Dialog>
  );
}
