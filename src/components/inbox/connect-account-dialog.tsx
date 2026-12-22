"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Building2, CheckCircle2, FlaskConical, Lock, Mail, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { ProviderRegistration } from "@/lib/inbox/providers/registry";
import { connectDevAccountAction, disconnectAccountAction, simulateIncomingAction } from "@/app/(app)/inbox/actions";
import type { ProviderIconId } from "@/lib/inbox/providers/registry";

/** Icon ids from the server registry resolved client-side. */
const PROVIDER_ICONS: Record<ProviderIconId, React.ComponentType<{ className?: string }>> = {
  mail: Mail,
  "flask-conical": FlaskConical,
  building: Building2,
};

function ProviderIcon({ iconId }: { iconId: ProviderIconId }) {
  const Icon = PROVIDER_ICONS[iconId]!;
  return <Icon className="size-4" aria-hidden="true" />;
}
import type { AccountView } from "@/lib/inbox/model";

/**
 * Connect Account (Part 3.2): honest provider availability. Gmail and Outlook
 * are disabled with the exact reason (credentials + approval) — never a fake
 * OAuth dance. The development mailbox connects for real through the same
 * pipeline. Also hosts account management: sync, simulate incoming (dev), and
 * disconnect with its data-deletion warning.
 */
export function ConnectAccountDialog({
  open,
  onOpenChange,
  providers,
  hasDevAccount,
  accounts = [],
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: ProviderRegistration[];
  hasDevAccount: boolean;
  accounts?: AccountView[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [connecting, setConnecting] = React.useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = React.useState<AccountView | null>(null);

  if (!open) return null;

  async function connectDev() {
    setConnecting(true);
    const result = await connectDevAccountAction();
    setConnecting(false);
    toast({
      title: result.ok ? "Development mailbox connected" : "Couldn't connect",
      description: result.message,
      variant: result.ok ? "success" : "danger",
    });
    if (result.ok) {
      onOpenChange(false);
      router.refresh();
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Connect an email account">
      <button type="button" className="absolute inset-0 bg-inverse/40 backdrop-blur-[2px]" aria-label="Close" onClick={() => onOpenChange(false)} />
      <div className="relative flex max-h-[86svh] w-full max-w-lg animate-zoom-in flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-xl">
        <div className="flex h-14 shrink-0 items-center border-b border-border px-5">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Connect an email account</h2>
            <p className="text-xs text-muted-foreground">OAuth only — MeetingOS never asks for your password.</p>
          </div>
          <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Close" onClick={() => onOpenChange(false)}>
            <X aria-hidden="true" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {/* Existing accounts management */}
          {accounts.length > 0 ? (
            <section aria-label="Connected accounts" className="mb-5">
              <p className="text-2xs font-semibold uppercase tracking-wider text-subtle-foreground">Connected</p>
              <ul className="mt-2 space-y-2">
                {accounts.map((account) => (
                  <li key={account.id} className="flex items-center gap-3 rounded-xl border border-border p-3">
                    <span className="flex size-8 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">
                      {account.displayName.slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-foreground">{account.displayName}</p>
                      <p className="text-2xs text-subtle-foreground">
                        {account.provider === "dev" ? "Development mailbox · sample data" : account.emailAddress}
                        {account.lastSyncAt
                          ? ` · synced ${new Date(account.lastSyncAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
                          : " · never synced"}
                      </p>
                      {account.status === "error" && account.lastSyncError ? (
                        <p className="mt-0.5 text-2xs text-danger-600">{account.lastSyncError}</p>
                      ) : null}
                    </div>
                    {account.provider === "dev" ? (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={async () => {
                          const result = await simulateIncomingAction(account.id);
                          toast({ title: result.ok ? "Message arrived" : "Couldn't simulate", description: result.message, variant: result.ok ? "success" : "danger" });
                          if (result.ok) router.refresh();
                        }}
                      >
                        Simulate incoming
                      </Button>
                    ) : null}
                    <Button variant="ghost" size="xs" className="text-danger-600 hover:bg-danger-50" onClick={() => setConfirmDisconnect(account)}>
                      Disconnect
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <ul className="space-y-3">
            {providers.map((provider) => {
              const blocked = provider.availability === "blocked";
              return (
                <li
                  key={provider.id}
                  className={cn(
                    "rounded-xl border p-4",
                    blocked ? "border-border bg-surface" : "border-border bg-background",
                  )}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={cn(
                        "flex size-9 shrink-0 items-center justify-center rounded-lg border",
                        provider.isDevelopment
                          ? "border-warning-200 bg-warning-50 text-warning-700"
                          : "border-border bg-surface text-muted-foreground",
                      )}
                    >
                      <ProviderIcon iconId={provider.iconId} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-[13px] font-semibold text-foreground">{provider.name}</p>
                        {provider.isDevelopment ? (
                          <span className="rounded border border-warning-200 bg-warning-50 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-warning-700">
                            Sample data
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{provider.description}</p>

                      {blocked ? (
                        <div className="mt-2.5 rounded-lg border border-border bg-background p-2.5">
                          <p className="flex items-start gap-1.5 text-2xs leading-relaxed text-subtle-foreground">
                            <Lock className="mt-px size-3 shrink-0" aria-hidden="true" />
                            {provider.blockedReason}
                          </p>
                        </div>
                      ) : provider.scopes.length > 0 ? (
                        <div className="mt-2">
                          <p className="flex items-center gap-1 text-2xs font-medium text-subtle-foreground">
                            <ShieldCheck className="size-3" aria-hidden="true" />
                            Requested permissions
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {provider.scopes.map((scope) => (
                              <code key={scope} className="rounded border border-border bg-surface px-1 py-px text-[10px] text-muted-foreground">
                                {scope}
                              </code>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                    <div className="shrink-0">
                      {blocked ? (
                        <Button variant="outline" size="sm" disabled aria-disabled>
                          Connect
                        </Button>
                      ) : provider.id === "dev" && hasDevAccount ? (
                        <span className="inline-flex items-center gap-1 text-2xs font-medium text-success-700">
                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                          Connected
                        </span>
                      ) : (
                        <Button variant={provider.isDevelopment ? "outline" : "primary"} size="sm" loading={connecting && provider.id === "dev"} onClick={provider.id === "dev" ? connectDev : undefined} disabled={provider.id !== "dev"}>
                          Connect
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <p className="mt-4 text-center text-2xs leading-relaxed text-subtle-foreground">
            Tokens are encrypted at rest on the server and never exposed to the browser. Minimum
            permissions only — read, compose, and send.
          </p>
        </div>
      </div>

      {confirmDisconnect ? (
        <ConfirmDisconnect
          account={confirmDisconnect}
          onClose={() => setConfirmDisconnect(null)}
          onDone={() => {
            setConfirmDisconnect(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function ConfirmDisconnect({
  account,
  onClose,
  onDone,
}: {
  account: AccountView;
  onClose: () => void;
  onDone: () => void;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Disconnect account">
      <button type="button" className="absolute inset-0 bg-inverse/40" aria-label="Cancel" onClick={onClose} />
      <div className="relative w-full max-w-md animate-zoom-in rounded-2xl border border-border bg-background p-5 shadow-xl">
        <h2 className="text-sm font-semibold text-foreground">Disconnect {account.displayName}?</h2>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Its conversations, drafts, and follow-ups are deleted from MeetingOS. Your mailbox at the
          provider is untouched — reconnecting re-syncs from scratch.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              const result = await disconnectAccountAction(account.id);
              setBusy(false);
              toast({ title: result.ok ? "Account disconnected" : "Couldn't disconnect", description: result.message, variant: result.ok ? "success" : "danger" });
              if (result.ok) onDone();
            }}
          >
            Disconnect and delete data
          </Button>
        </div>
      </div>
    </div>
  );
}
