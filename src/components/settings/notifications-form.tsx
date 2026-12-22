"use client";

import { SwitchRow } from "@/components/ui/switch";
import { useLocalState } from "@/lib/use-local-state";

interface NotificationPrefs {
  meetingInvites: boolean;
  mentions: boolean;
  followUpReminders: boolean;
  weeklyDigest: boolean;
}

const defaultPrefs: NotificationPrefs = {
  meetingInvites: true,
  mentions: true,
  followUpReminders: true,
  weeklyDigest: false,
};

const rows = [
  {
    key: "meetingInvites" as const,
    title: "Meeting invitations",
    description: "When someone schedules a meeting with you.",
  },
  {
    key: "mentions" as const,
    title: "Mentions and direct messages",
    description: "When someone needs you in a conversation.",
  },
  {
    key: "followUpReminders" as const,
    title: "Follow-up reminders",
    description: "When a commitment you made is coming due.",
  },
  {
    key: "weeklyDigest" as const,
    title: "Weekly digest",
    description: "A Monday summary of the week ahead and what you owe.",
  },
];

export function NotificationsForm() {
  const [prefs, setPrefs] = useLocalState<NotificationPrefs>(
    "meetingos:notification-prefs",
    defaultPrefs,
  );

  return (
    <div className="rounded-xl border bg-background shadow-xs">
      <div className="divide-y">
        {rows.map((row) => (
          <SwitchRow
            key={row.key}
            id={`notification-${row.key}`}
            title={row.title}
            description={row.description}
            checked={prefs[row.key]}
            onCheckedChange={(checked) =>
              setPrefs((current) => ({ ...current, [row.key]: checked === true }))
            }
          />
        ))}
      </div>
      <p className="border-t px-5 py-4 text-xs leading-relaxed text-subtle-foreground">
        Delivery begins when notifications ship with the product — your choices are already
        saved on this device and ready.
      </p>
    </div>
  );
}
