"use client";

import * as React from "react";
import { Choice } from "@/components/communicate/create-dialogs";
import { PhotoPicker } from "@/components/communicate/photo-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { SegmentedControl } from "@/components/ui/segmented";
import { SwitchRow } from "@/components/ui/switch";
import { useAccount } from "@/lib/account-context";
import { changeChatPrefs, useChatPrefs } from "@/lib/communicate/chat-prefs";
import { api } from "@/lib/communicate/client";
import type { PolicyView, ProfileSettings } from "@/lib/communicate/model";
import { disablePush, enablePush, pushState, type PushState } from "@/lib/communicate/push-client";

/** Own choices, and for administrators the rules of the organization. Changes are saved at once. */
export function CommunicateSettings({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const admin = account?.activeOrganization.role !== "member" && !account?.activeOrganization.personal;
  const [tab, setTab] = React.useState<"mine" | "rules">("mine");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100svh-2rem)] max-w-lg overflow-y-auto">
        <DialogHeader><DialogTitle>Communicate settings</DialogTitle><DialogDescription>Changes are saved right away.</DialogDescription></DialogHeader>
        {admin ? <SegmentedControl aria-label="Settings" value={tab} onValueChange={setTab} options={[{ value: "mine", label: "For me" }, { value: "rules", label: `Rules for ${account!.activeOrganization.name}` }]} /> : null}
        {tab === "mine" ? <div className="space-y-6"><PhotoPicker /><PersonalChatSettings /></div> : <CommunicateRules />}
      </DialogContent>
    </Dialog>
  );
}

export function PersonalChatSettings() {
  const [settings, setSettings] = React.useState<ProfileSettings | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [push, setPush] = React.useState<PushState | "loading">("loading");
  React.useEffect(() => {
    void api<ProfileSettings>("presence").then((result) => (result.ok ? setSettings(result.data) : setProblem(result.message)));
    void pushState().then(setPush);
  }, []);
  async function save(change: Partial<ProfileSettings>) {
    const before = settings!;
    setProblem(null);
    setSettings({ ...before, ...change });
    const result = await api<ProfileSettings>("presence", { method: "PATCH", body: change });
    if (!result.ok) {
      setSettings(before);
      setProblem(result.message);
    }
  }
  const prefs = useChatPrefs();
  if (!settings) return <p className="py-4 text-[13px] text-muted-foreground">{problem ?? "Loading…"}</p>;
  const row = (key: "notifyDirect" | "notifyMentions" | "notifyThreads" | "notifyCalls" | "sound" | "shareLastActive" | "readReceipts", title: string, description?: string) => <SwitchRow id={`chat-${key}`} title={title} description={description} checked={settings[key]} onCheckedChange={(on) => void save({ [key]: on })} />;
  return (
    <div className="space-y-6">
      {problem ? <p role="alert" className="text-[13px] text-danger-700">{problem}</p> : null}
      <section className="space-y-3">
        <h3 className="text-[13px] font-semibold">Writing</h3>
        <SwitchRow id="chat-enter" title="Enter sends the message" description={prefs.enterSends ? "Shift and Enter starts a new line." : "Enter starts a new line. Ctrl or ⌘ and Enter sends."} checked={prefs.enterSends} onCheckedChange={(on) => changeChatPrefs({ enterSends: on })} />
      </section>
      <section className="space-y-3 border-t pt-5">
        <h3 className="text-[13px] font-semibold">Notifications</h3>
        {row("notifyDirect", "Direct messages and groups")}
        {row("notifyMentions", "Mentions")}
        {row("notifyThreads", "Replies in threads I follow")}
        {row("notifyCalls", "Calls")}
        {row("sound", "Play a sound")}
        <SwitchRow
          id="chat-push"
          title="On this device, also when MeetingOS is closed"
          description={{ loading: "", on: "Shows who wrote, never what.", off: "Shows who wrote, never what.", unsupported: "This browser can't do that.", blocked: "The browser blocks notifications for this site. Allow them in the address bar.", unavailable: "Not set up on this server yet." }[push]}
          checked={push === "on"}
          disabled={push !== "on" && push !== "off"}
          onCheckedChange={async (on) => {
            setPush("loading");
            setPush(on ? await enablePush() : await disablePush());
          }}
        />
      </section>
      <section className="space-y-3 border-t pt-5">
        <h3 className="text-[13px] font-semibold">Privacy</h3>
        {row("readReceipts", "Show others what I've read", "If this is off, you don't see it from others either.")}
        {row("shareLastActive", "Show when I was last active")}
      </section>
    </div>
  );
}

const WHO = [{ value: "everyone", label: "Everybody" }, { value: "admins", label: "Administrators only" }];

export function CommunicateRules() {
  const [policy, setPolicy] = React.useState<PolicyView | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState<number | null>(null);
  React.useEffect(() => {
    void api<PolicyView>("policy").then((result) => (result.ok ? setPolicy(result.data) : setProblem(result.message)));
  }, []);
  async function save(change: Partial<PolicyView>) {
    const before = policy!;
    setProblem(null);
    setPolicy({ ...before, ...change });
    const result = await api<PolicyView>("policy", { method: "PATCH", body: change });
    if (!result.ok) {
      setPolicy(before);
      setProblem(result.message);
    }
  }
  if (!policy) return <p className="py-4 text-[13px] text-muted-foreground">{problem ?? "Loading…"}</p>;
  const who = (key: "createPublicChannels" | "createPrivateChannels" | "inviteGuests" | "mentionEveryone", label: string) => <Field label={label} htmlFor={`rule-${key}`}><Choice value={policy[key]} onChange={(value) => void save({ [key]: value })} options={WHO} /></Field>;
  const numbers = (values: number[], unit: string, current: number) => [...new Set([...values, current])].sort((a, b) => a - b).map((value) => ({ value: String(value), label: `${value.toLocaleString("en-US")} ${unit}` }));
  return (
    <div className="space-y-6">
      {problem ? <p role="alert" className="text-[13px] text-danger-700">{problem}</p> : null}
      <section className="grid gap-4 sm:grid-cols-2">
        {who("createPublicChannels", "Create public channels")}
        {who("createPrivateChannels", "Create private channels")}
        {who("inviteGuests", "Invite guests")}
        {who("mentionEveryone", "Mention @everyone")}
        <Field label="Delete others' messages" htmlFor="rule-delete"><Choice value={policy.deleteMessages} onChange={(value) => void save({ deleteMessages: value as "own" })} options={[{ value: "own", label: "Nobody" }, { value: "admins", label: "Channel admins" }]} /></Field>
        <Field label="Edit own messages" htmlFor="rule-edit"><Choice value={String(policy.editWindowMinutes ?? "always")} onChange={(value) => void save({ editWindowMinutes: value === "always" ? null : Number(value) })} options={[{ value: "always", label: "Any time" }, { value: "15", label: "For 15 minutes" }, { value: "1440", label: "For a day" }, { value: "0", label: "Never" }, ...(policy.editWindowMinutes !== null && ![0, 15, 1440].includes(policy.editWindowMinutes) ? [{ value: String(policy.editWindowMinutes), label: `For ${policy.editWindowMinutes} minutes` }] : [])]} /></Field>
        <Field label="Largest file" htmlFor="rule-file"><Choice value={String(policy.maxFileMb)} onChange={(value) => void save({ maxFileMb: Number(value) })} options={numbers([10, 25, 50], "MB", policy.maxFileMb)} /></Field>
        <Field label="Storage for files" htmlFor="rule-quota"><Choice value={String(policy.storageQuotaMb / 1024)} onChange={(value) => void save({ storageQuotaMb: Math.round(Number(value) * 1024) })} options={numbers([1, 5, 20, 100], "GB", policy.storageQuotaMb / 1024)} /></Field>
      </section>
      <section className="space-y-4 border-t pt-5">
        <Field label="Keep messages" htmlFor="rule-keep" description="Older messages and files are deleted for everybody, for good.">
          <Choice value={String(policy.retentionDays ?? "always")} onChange={(value) => (value === "always" ? void save({ retentionDays: null }) : setAsking(Number(value)))} options={[{ value: "always", label: "Forever" }, ...[30, 90, 365, 1095].map((days) => ({ value: String(days), label: days < 365 ? `${days} days` : days === 365 ? "1 year" : "3 years" })), ...(policy.retentionDays && ![30, 90, 365, 1095].includes(policy.retentionDays) ? [{ value: String(policy.retentionDays), label: `${policy.retentionDays} days` }] : [])]} />
        </Field>
        {asking ? (
          <div role="alert" className="rounded-xl bg-danger-50 p-3.5 text-[13px] leading-5"><p className="font-semibold">Delete everything older than {asking} days?</p><p>This includes messages and files that already exist. They can&apos;t be brought back.</p><div className="mt-2.5 flex gap-2"><Button size="sm" variant="destructive" onClick={() => { void save({ retentionDays: asking }); setAsking(null); }}>Delete old messages</Button><Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Cancel</Button></div></div>
        ) : null}
        <SwitchRow id="rule-ai" title="Allow AI in Communicate" description="Summaries, reply drafts, translation and answers. Messages are sent to the AI provider only when somebody asks." checked={policy.aiEnabled} onCheckedChange={(aiEnabled) => void save({ aiEnabled })} />
      </section>
    </div>
  );
}
