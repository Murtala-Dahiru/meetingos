"use client";

import * as React from "react";
import { SettingsLink, SettingsPage, SettingsRow, SettingsSection } from "@/components/settings/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export interface ServiceState {
  name: string;
  ok: boolean;
  note: string;
}
export function HelpSettings({ version, contact, services }: { version: string; contact: string | null; services: ServiceState[] }) {
  const [copied, setCopied] = React.useState(false);
  const browser = React.useSyncExternalStore(() => () => undefined, () => `${navigator.userAgent}\n${window.screen.width} × ${window.screen.height}, ${window.devicePixelRatio}x\n${Intl.DateTimeFormat().resolvedOptions().timeZone}\n${navigator.onLine ? "Online" : "Offline"}`, () => "");
  const [agent, screen, zone] = browser.split("\n");
  const text = `MeetingOS ${version}\n${browser}\n${services.map((item) => `${item.name}: ${item.ok ? "ready" : "not set up"}`).join("\n")}`;
  return (
    <SettingsPage title="Help and about" description="Answers, how to reach us, and what you're using.">
      <SettingsSection id="support" title="Help and support">
        <SettingsLink title="Common questions" description="Signing in, joining a meeting, changing a booking." href="/support" />
        <SettingsRow title="Contact and feedback" description={contact ? <a href={`mailto:${contact}`} className="font-medium text-brand-700 underline-offset-4 hover:underline">{contact}</a> : "No contact address has been published for this server yet. An admin of your organization can help in the meantime."} />
      </SettingsSection>
      <SettingsSection id="legal" title="Terms and privacy">
        <SettingsLink title="Terms" href="/terms" /><SettingsLink title="Privacy" href="/privacy" /><SettingsLink title="Cookies" href="/cookies" />
      </SettingsSection>
      <SettingsSection title="This version"><SettingsRow id="version" title="MeetingOS" wrap={false}><span className="text-body tabular-nums text-muted-foreground">{version}</span></SettingsRow></SettingsSection>
      <SettingsSection id="system" title="System information" description="Useful when you ask for help. It contains nothing you wrote." action={<Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}>{copied ? "Copied" : "Copy"}</Button>}>
        {services.map((item) => <SettingsRow key={item.name} title={item.name} description={item.note} wrap={false}><Badge variant={item.ok ? "success" : undefined}>{item.ok ? "Ready" : "Not set up"}</Badge></SettingsRow>)}
        <SettingsRow title="Browser" description={agent} />
        <SettingsRow title="Screen and time zone" description={[screen, zone].filter(Boolean).join(", ")} />
      </SettingsSection>
    </SettingsPage>
  );
}
