"use client";

import * as React from "react";
import Link from "next/link";
import { saveChat, saveSchedule } from "@/components/settings/client";
import { StatusForm } from "@/components/communicate/status-menu";
import { SettingsLink, SettingsPage, SettingsRow, SettingsSection, SettingsSelect, SettingsToggle, useServerValue } from "@/components/settings/ui";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { changeChatPrefs, useChatPrefs } from "@/lib/communicate/chat-prefs";
import type { ProfileSettings } from "@/lib/communicate/model";
import { disablePush, enablePush, pushState, type PushState } from "@/lib/communicate/push-client";
import { NOTICE_CATEGORIES, type NoticeCategory, type NoticePrefs } from "@/lib/settings/model";
import { reportSave, saveToAccount } from "@/lib/settings/sync";
import type { ScheduleView } from "@/lib/server/settings/schedule";

const link = "font-medium text-brand-700 underline-offset-4 hover:underline";
const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const minuteOf = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));

export interface Channels {
  /** The server can send to browsers that are closed. */
  push: boolean;
  /** The server has a mail service of its own. */
  mail: boolean;
}

export function NotificationSettings({ notices: initial, chat, schedule, channels }: { notices: NoticePrefs; chat: ProfileSettings; schedule: ScheduleView; channels: Channels }) {
  const [notices, setNotices] = React.useState(initial);
  const [talk, changeTalk] = useServerValue(chat, saveChat);
  const [time, changeTime] = useServerValue(schedule, saveSchedule);
  const [push, setPush] = React.useState<PushState | "loading">("loading");
  React.useEffect(() => void pushState().then(setPush), []);

  function set(id: NoticeCategory, part: Partial<{ app: boolean; push: boolean }>) {
    setNotices((current) => ({ ...current, [id]: { ...current[id], ...part } }));
    saveToAccount({ notifications: { [id]: part } });
  }
  async function switchPush(on: boolean) {
    setPush("loading");
    const next = await (on ? enablePush() : disablePush()).catch(() => "off" as const);
    setPush(next);
    if (on && next === "off") reportSave("failed", "This device couldn't be registered. Try again.");
  }
  const talkRow = (key: "notifyDirect" | "notifyMentions" | "notifyThreads" | "notifyCalls", title: string) => <SettingsToggle id={key} title={title} checked={talk[key]} onChange={(on) => void changeTalk({ [key]: on })} />;
  const quiet = time.quietHoursEnabled;

  return (
    <SettingsPage title="Notifications" description="What reaches you and where. The bell at the top keeps the list.">
      <SettingsSection id="categories" title="What you hear about" description={channels.push ? "In the app, and on devices you switched on below." : "In the app. This server can't send to closed browsers yet, so that column has no effect until it can."}>
        <table className="w-full">
          <thead><tr className="text-caption text-muted-foreground"><th scope="col" className="py-2 text-left font-medium"><span className="sr-only">Category</span></th><th scope="col" className="w-16 py-2 text-center font-medium">In app</th><th scope="col" className="w-16 py-2 text-center font-medium">Push</th></tr></thead>
          <tbody>
            {NOTICE_CATEGORIES.map((category) => (
              <tr key={category.id} className="border-t">
                <th scope="row" className="py-3 pr-4 text-left font-normal"><span className="block text-body font-medium text-foreground">{category.label}</span><span className="block text-[13px] leading-5 text-muted-foreground">{category.description}</span></th>
                <td className="text-center"><Switch aria-label={`${category.label}, in the app`} checked={notices[category.id].app} onCheckedChange={(app) => set(category.id, { app })} /></td>
                <td className="text-center"><Switch aria-label={`${category.label}, push`} disabled={!notices[category.id].app || !channels.push} checked={notices[category.id].app && notices[category.id].push} onCheckedChange={(on) => set(category.id, { push: on })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <SettingsToggle id="follow-up-reminders" title="Remind me of follow-ups" description="At the time you set, or when one is due." checked={time.followUpReminders} onChange={(followUpReminders) => void changeTime({ followUpReminders })} />
      </SettingsSection>

      <SettingsSection id="messages" title="Messages and calls" description="From Communicate. A single conversation can be muted there.">
        {talkRow("notifyDirect", "Direct messages and groups")}
        {talkRow("notifyMentions", "Mentions")}
        {talkRow("notifyThreads", "Replies in threads I follow")}
        {talkRow("notifyCalls", "Calls")}
      </SettingsSection>

      <SettingsSection title="How">
        <SettingsToggle id="push" title="On this device, also when MeetingOS is closed" description={{ loading: "Checking this browser…", on: "Shows who wrote, never what.", off: "Shows who wrote, never what.", unsupported: "This browser can't do that.", blocked: "The browser blocks notifications for this site. Allow them next to the address, then come back.", unavailable: "Not set up on this server yet." }[push]} checked={push === "on"} disabled={push !== "on" && push !== "off"} onChange={(on) => void switchPush(on)} />
        <SettingsToggle id="sound" title="Play a sound" description="For new messages and calls while MeetingOS is open." checked={talk.sound} onChange={(sound) => void changeTalk({ sound })} />
        <SettingsToggle id="email-notices" title="Email about bookings" description={channels.mail ? "When somebody books, moves or cancels time with you. Other notifications aren't sent by email." : "This server has no mail service yet, so no notification is sent by email. Your choice counts once it has one."} checked={time.bookingEmails} onChange={(bookingEmails) => void changeTime({ bookingEmails })} />
      </SettingsSection>

      <SettingsSection id="quiet-hours" title="Quiet hours" description="Reminders wait and nothing is pushed to your devices. The list in the app still fills.">
        <SettingsToggle id="quiet-on" title="Keep quiet hours" checked={quiet} onChange={(quietHoursEnabled) => void changeTime({ quietHoursEnabled })} />
        {quiet ? (
          <SettingsRow title="From and to" description={<>In your time zone, {time.timeZone.replaceAll("_", " ")}. <Link href="/settings/region#time-zone" className={link}>Change it</Link></>}>
            <Input type="time" aria-label="Quiet from" className="w-32 max-sm:h-11" defaultValue={clock(time.quietStartMinute)} onBlur={(event) => event.target.value && minuteOf(event.target.value) !== time.quietStartMinute && void changeTime({ quietStartMinute: minuteOf(event.target.value) })} />
            <Input type="time" aria-label="Quiet until" className="w-32 max-sm:h-11" defaultValue={clock(time.quietEndMinute)} onBlur={(event) => event.target.value && minuteOf(event.target.value) !== time.quietEndMinute && void changeTime({ quietEndMinute: minuteOf(event.target.value) })} />
          </SettingsRow>
        ) : null}
      </SettingsSection>

      <SettingsSection id="always" title="What always arrives" description="You can't switch these off, because missing one could cost you access, a message or a meeting.">
        <ul className="list-disc space-y-1 py-3 pl-5 text-body text-foreground">
          <li>Security: a new device, a changed password, two-step verification</li>
          <li>Email that couldn&apos;t be sent</li>
          <li>A mailbox, calendar or video service that has to be connected again</li>
          <li>Somebody in the waiting room of your meeting</li>
          <li>A booking that may overlap, has no video link, or whose guest wasn&apos;t emailed</li>
        </ul>
      </SettingsSection>
    </SettingsPage>
  );
}

export function CommunicateSettingsPage({ chat, privacyOnly = false }: { chat: ProfileSettings; privacyOnly?: boolean }) {
  const [settings, change] = useServerValue(chat, saveChat);
  const prefs = useChatPrefs();
  const privacy = (
    <SettingsSection title="What others see">
      <SettingsToggle id="read-receipts" title="Show others what I've read" description="If this is off, you don't see it from others either." checked={settings.readReceipts} onChange={(readReceipts) => void change({ readReceipts })} />
      <SettingsToggle id="last-active" title="Show when I was last active" checked={settings.shareLastActive} onChange={(shareLastActive) => void change({ shareLastActive })} />
    </SettingsSection>
  );
  if (privacyOnly) return privacy;
  return (
    <SettingsPage title="Communicate" description="How messages work for you. Rules for everybody are set by your organization.">
      <SettingsSection id="presence" title="Presence and status" description="A meeting or call shows by itself.">
        <div className="max-w-md px-2 py-4"><StatusForm onDone={() => reportSave("saved")} /></div>
      </SettingsSection>
      <SettingsSection id="writing" title="Writing">
        <SettingsToggle id="enter-sends" title="Enter sends the message" description={prefs.enterSends ? "Shift and Enter starts a new line." : "Enter starts a new line. Ctrl or ⌘ with Enter sends."} checked={prefs.enterSends} onChange={(enterSends) => changeChatPrefs({ enterSends })} />
        <SettingsToggle id="format-bar" title="Show the formatting buttons" description="Above the field you write in." checked={prefs.formatBar} onChange={(formatBar) => changeChatPrefs({ formatBar })} />
      </SettingsSection>
      <SettingsSection title="Lists">
        <SettingsSelect id="channel-order" title="Channel order" value={prefs.channelOrder} onChange={(channelOrder) => changeChatPrefs({ channelOrder })} options={[{ value: "name", label: "By name" }, { value: "recent", label: "Latest message first" }]} />
      </SettingsSection>
      {privacy}
      <SettingsSection title="Related">
        <SettingsLink title="Notifications for messages and calls" href="/settings/notifications#messages" />
      </SettingsSection>
    </SettingsPage>
  );
}
