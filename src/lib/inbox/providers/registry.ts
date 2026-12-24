import type { ProviderId } from "@/lib/inbox/model";

/**
 * Provider registry (Part 3.1). Availability is computed on the server and
 * only serializable data reaches the client — credential names are never
 * exposed to the browser, and icons travel as ids resolved client-side.
 */

export type ProviderIconId = "mail" | "flask-conical" | "building";

export interface ProviderRegistration {
  id: ProviderId;
  name: string;
  description: string;
  /** Client-side icon lookup (components can't cross the server boundary). */
  iconId: ProviderIconId;
  /** What the user is asked to allow, in plain words. */
  permissions: string[];
  availability: "available" | "blocked";
  /** Present when blocked — the honest reason shown in the UI. */
  blockedReason?: string;
  isDevelopment: boolean;
}

/** Sample data stays out of production unless demo mode is switched on. */
export function devMailboxEnabled(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.DEMO_MODE_ENABLED === "true";
}

function configured(prefix: "GMAIL" | "OUTLOOK"): boolean {
  return Boolean(process.env[`${prefix}_CLIENT_ID`] && process.env[`${prefix}_CLIENT_SECRET`] && process.env.APP_URL);
}

const NOT_CONFIGURED = "Not available yet. An administrator has to set up this provider for your workspace first.";

export function providerRegistrations(): ProviderRegistration[] {
  const gmail = configured("GMAIL");
  const outlook = configured("OUTLOOK");
  return [
    {
      id: "gmail",
      name: "Gmail",
      description: "Personal Gmail and Google Workspace mailboxes.",
      iconId: "mail",
      permissions: ["Read your mail", "Organize it: read state, stars, archive, trash", "Send messages you write"],
      availability: gmail ? "available" : "blocked",
      blockedReason: gmail ? undefined : NOT_CONFIGURED,
      isDevelopment: false,
    },
    {
      id: "outlook",
      name: "Outlook",
      description: "Outlook.com and Microsoft 365 mailboxes.",
      iconId: "mail",
      permissions: ["Read your mail", "Organize it: read state, flags, archive, trash", "Send messages you write"],
      availability: outlook ? "available" : "blocked",
      blockedReason: outlook ? undefined : NOT_CONFIGURED,
      isDevelopment: false,
    },
    ...(devMailboxEnabled()
      ? [
          {
            id: "dev" as const,
            name: "Development mailbox",
            description: "Sample messages for testing. Nothing you send leaves MeetingOS.",
            iconId: "flask-conical" as const,
            permissions: [],
            availability: "available" as const,
            isDevelopment: true,
          },
        ]
      : []),
  ];
}
