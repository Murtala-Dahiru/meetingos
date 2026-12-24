import type { Metadata } from "next";
import { IntegrationSettings, type ConnectionView } from "@/components/settings/integrations";
import { providerRegistrations } from "@/lib/inbox/providers/registry";
import { calendarProviderOptions } from "@/lib/server/calendar/providers/registry";
import { getCalendars } from "@/lib/server/calendar/queries";
import { getZoomView } from "@/lib/server/conferencing/connections";
import { prisma } from "@/lib/server/db";
import { accountToView } from "@/lib/server/inbox/queries";
import { listAddressBooks } from "@/lib/server/people/address-books";
import { signedInUser } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "Integrations" };

const MISSING = [
  { name: "Slack", why: "MeetingOS can't connect to Slack." },
  { name: "Microsoft Teams chat", why: "Teams meeting links work through an Outlook calendar. Chats can't be connected." },
];

export default async function IntegrationSettingsPage() {
  const user = await signedInUser();
  const [mailboxes, calendars, zoom, books] = await Promise.all([
    prisma.connectedAccount.findMany({ where: { userId: user.id, status: { not: "disconnected" } }, orderBy: { createdAt: "asc" } }),
    getCalendars(user.id),
    getZoomView(user.id),
    listAddressBooks(user.id),
  ]);
  const accounts = await Promise.all(mailboxes.map((row) => accountToView(row)));
  const stateOf = (status: "none" | "connected" | "needs-reconnect", available: boolean) => (status === "connected" ? "connected" : status === "needs-reconnect" ? "attention" : available ? "available" : "unavailable") as ConnectionView["state"];

  const connections: ConnectionView[] = [
    ...calendars.accounts.map((item): ConnectionView => ({ key: item.id, kind: "calendar", provider: item.provider, id: item.id, name: { google: "Google Calendar", outlook: "Outlook Calendar", dev: "Sample calendar" }[item.provider], account: item.emailAddress, state: item.status === "connected" ? "connected" : "attention", problem: item.lastSyncError, lastSyncAt: item.lastSyncAt })),
    ...calendarProviderOptions().filter((option) => option.id !== "dev").map((option): ConnectionView => ({ key: `new-${option.id}`, kind: "calendar", provider: option.id, id: null, name: calendars.accounts.some((item) => item.provider === option.id) ? `Another ${option.label}` : option.label, account: null, state: option.available ? "available" : "unavailable", problem: null, lastSyncAt: null })),
    { key: "zoom", kind: "zoom", provider: "zoom", id: null, name: "Zoom", account: zoom.emailAddress, state: stateOf(zoom.status, zoom.available), problem: zoom.status === "needs-reconnect" ? "Zoom ended the connection. Connect it again to make new links." : null, lastSyncAt: null },
    ...books.map((book): ConnectionView => ({ key: book.id, kind: "contacts", provider: book.id, id: null, name: book.name, account: book.emailAddress, state: stateOf(book.status, book.available), problem: book.status === "needs-reconnect" ? "The connection has ended. Connect it again to import more." : null, lastSyncAt: book.lastImportAt })),
  ];
  return <IntegrationSettings accounts={accounts} providers={providerRegistrations()} connections={connections} missing={MISSING} />;
}
