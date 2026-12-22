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
  /** OAuth scopes this provider would request — shown before connecting. */
  scopes: string[];
  availability: "available" | "blocked";
  /** Present when blocked — the honest reason shown in the UI. */
  blockedReason?: string;
  isDevelopment: boolean;
}

const GMAIL_SCOPES = [
  "gmail.readonly",
  "gmail.send",
  "gmail.compose",
  "gmail.modify",
];

const OUTLOOK_SCOPES = [
  "offline_access",
  "openid",
  "email",
  "profile",
  "Mail.Read",
  "Mail.ReadBasic",
  "Mail.Send",
  "Mail.ReadWrite",
];

export function providerRegistrations(): ProviderRegistration[] {
  const gmailConfigured = Boolean(
    process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET,
  );
  const outlookConfigured = Boolean(
    process.env.OUTLOOK_CLIENT_ID && process.env.OUTLOOK_CLIENT_SECRET,
  );

  return [
    {
      id: "gmail",
      name: "Gmail",
      description: "Sync Gmail threads, send as yourself, and triage with AI context.",
      iconId: "mail",
      scopes: GMAIL_SCOPES,
      availability: gmailConfigured ? "available" : "blocked",
      blockedReason: gmailConfigured
        ? undefined
        : "Needs a verified Google Cloud OAuth client (client ID + secret) with the Gmail scopes and an approved redirect URI. No Google credentials are configured in this environment, so connecting is disabled rather than simulated.",
      isDevelopment: false,
    },
    {
      id: "outlook",
      name: "Microsoft Outlook",
      description: "Sync Outlook mail through Microsoft Graph beside your other accounts.",
      iconId: "mail",
      scopes: OUTLOOK_SCOPES,
      availability: outlookConfigured ? "available" : "blocked",
      blockedReason: outlookConfigured
        ? undefined
        : "Needs an Azure AD app registration (client ID + secret) with Mail scopes and a verified redirect URI. No Microsoft credentials are configured in this environment, so connecting is disabled rather than simulated.",
      isDevelopment: false,
    },
    {
      id: "dev",
      name: "Development mailbox",
      description:
        "A local mailbox with clearly labeled sample data. Exercises the real sync engine, threading, drafts, and sending — the same pipeline Gmail and Outlook use.",
      iconId: "flask-conical",
      scopes: [],
      availability: "available",
      isDevelopment: true,
    },
  ];
}
