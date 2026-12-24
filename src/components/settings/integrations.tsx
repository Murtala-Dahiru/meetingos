"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { disconnectCalendarAction } from "@/app/(app)/calendar/actions";
import { disconnectZoomAction } from "@/app/(app)/calendar/scheduling/actions";
import { AccountsPanel } from "@/components/inbox/connect-account-dialog";
import { request } from "@/components/settings/client";
import { IntegrationConnectionCard, SettingsPage, SettingsSection, type ConnectionState } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { LocalTime } from "@/components/ui/local-time";
import { useToast } from "@/components/ui/toast";
import type { AccountView } from "@/lib/inbox/model";
import type { ProviderRegistration } from "@/lib/inbox/providers/registry";

/** A connection as the page needs it. Keys and tokens never leave the server. */
export interface ConnectionView {
  key: string;
  kind: "calendar" | "zoom" | "contacts";
  provider: string;
  id: string | null;
  name: string;
  account: string | null;
  state: ConnectionState;
  problem: string | null;
  lastSyncAt: string | null;
}
const PERMISSIONS: Record<ConnectionView["kind"], string[]> = { calendar: ["Read your calendars", "Create, change and delete events"], zoom: ["Create, change and delete Zoom meetings for you"], contacts: ["Read your contacts"] };
const SYNCED: Record<ConnectionView["kind"], string> = { calendar: "Copies of your events. They go when you disconnect.", zoom: "Links of the meetings it made.", contacts: "Only people you import." };
const DETAIL: Record<ConnectionView["kind"], string> = { calendar: "See and plan your events here, both ways.", zoom: "Gives events and bookings a Zoom link of your own.", contacts: "Imported when you ask for it, never by itself." };
const LEAVING: Record<ConnectionView["kind"], string> = { calendar: "MeetingOS deletes its access and its copies of the events. Your calendar itself isn't changed.", zoom: "Meetings already made keep their links. MeetingOS can no longer move or cancel them.", contacts: "MeetingOS deletes its access. People you imported stay." };

export function IntegrationSettings({ accounts, providers, connections, missing }: { accounts: AccountView[]; providers: ProviderRegistration[]; connections: ConnectionView[]; missing: { name: string; why: string }[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [leaving, setLeaving] = React.useState<ConnectionView | null>(null);

  async function connect(item: ConnectionView) {
    setBusy(item.key);
    const answer = item.kind === "calendar" ? await request<{ url: string }>(`/api/calendar/oauth/${item.provider}/start`, "POST", item.id ? { accountId: item.id } : {}) : item.kind === "zoom" ? await request<{ url: string }>("/api/conferencing/zoom/start", "POST", {}) : await request<{ url: string }>("/api/people/address-books", "POST", { action: "connect", provider: item.provider });
    if (answer.ok) return window.location.assign(answer.url);
    setBusy(null);
    toast({ title: "Not connected", description: answer.message, variant: "danger" });
  }
  async function disconnect() {
    const item = leaving!;
    setBusy(item.key);
    const answer = await (item.kind === "calendar" ? disconnectCalendarAction(item.id!) : item.kind === "zoom" ? disconnectZoomAction() : request("/api/people/address-books", "POST", { action: "disconnect", provider: item.provider })).catch(() => ({ ok: false as const, message: "Check your connection and try again." }));
    setBusy(null);
    setLeaving(null);
    toast(answer.ok ? { title: `${item.name} is disconnected`, variant: "success" } : { title: "Still connected", description: answer.message, variant: "danger" });
    router.refresh();
  }
  const list = (kind: ConnectionView["kind"]) => (
    <ul>{connections.filter((item) => item.kind === kind).map((item) => {
      const there = item.state === "connected" || item.state === "attention";
      return (
        <IntegrationConnectionCard
          key={item.key}
          name={item.name}
          account={item.account}
          state={item.state}
          permissions={item.state === "unavailable" ? undefined : PERMISSIONS[kind]}
          synced={there ? <>{SYNCED[kind]}{item.lastSyncAt ? <> Last updated <LocalTime iso={item.lastSyncAt} options={{ day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }} />.</> : null}</> : undefined}
          detail={item.problem ?? (item.state === "unavailable" ? "Not set up on this server. An administrator of the server has to add it first." : there ? null : DETAIL[kind])}
          actions={<>
            {item.state === "available" || item.state === "attention" ? <Button type="button" size="sm" variant="outline" loading={busy === item.key && !leaving} onClick={() => void connect(item)}>{item.state === "attention" ? "Connect again" : "Connect"}</Button> : null}
            {there ? <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => setLeaving(item)}>Disconnect</Button> : null}
          </>}
        />
      );
    })}</ul>
  );
  return (
    <SettingsPage title="Integrations" description="Services connected to your account. Only you see what comes from them, and you can end each one here.">
      <SettingsSection id="mail" title="Mail" description="Read, sorted and answered in your Inbox."><div className="py-4"><AccountsPanel accounts={accounts} providers={providers} /></div></SettingsSection>
      <SettingsSection id="calendar" title="Calendars">{list("calendar")}</SettingsSection>
      <SettingsSection id="video" title="Video" description="Meetings in MeetingOS need no connection. Google Meet and Microsoft Teams links come with a connected Google or Outlook calendar.">{list("zoom")}</SettingsSection>
      <SettingsSection id="contacts" title="Address books">{list("contacts")}</SettingsSection>
      <SettingsSection id="not-available" title="Not available"><ul>{missing.map((item) => <IntegrationConnectionCard key={item.name} name={item.name} state="unavailable" detail={item.why} />)}</ul></SettingsSection>
      <ConfirmDialog open={leaving !== null} onOpenChange={(open) => !open && setLeaving(null)} tone="danger" loading={busy !== null} title={`Disconnect ${leaving?.name}?`} description={leaving ? LEAVING[leaving.kind] : undefined} confirmLabel="Disconnect" onConfirm={() => void disconnect()} />
    </SettingsPage>
  );
}
