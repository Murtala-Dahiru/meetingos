import type { MailOutcome } from "@/lib/server/calendar/mail";

/**
 * The app's own outgoing mail, for people whose host has no mailbox connected
 * and for hosts themselves. Off until MAIL_API_KEY and MAIL_FROM are set.
 *
 * Speaks Resend's HTTP API. Another provider only has to replace `post`.
 * "sent" means the provider accepted the message, not that it was read.
 */

const ENDPOINT = "https://api.resend.com/emails";

export const mailServiceReady = () => Boolean(process.env.MAIL_API_KEY && process.env.MAIL_FROM);

export interface ServiceMail {
  to: string;
  subject: string;
  lines: (string | null | undefined | false)[];
  ics?: string;
  /** Repeating a message with the same key sends it once. */
  key: string;
  fromName: string;
  replyTo?: string;
}

/** Names come from people: nothing in them may add an address or a header. */
const safeName = (name: string) => name.replace(/[\u0000-\u001f\u007f"\\<>,;:@]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 250);

export async function sendServiceMail(mail: ServiceMail): Promise<MailOutcome> {
  const { MAIL_API_KEY: apiKey, MAIL_FROM: from } = process.env;
  if (!apiKey || !from) return "no-account";
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": mail.key },
      body: JSON.stringify({
        from: `"${safeName(mail.fromName)}" <${from}>`,
        to: [mail.to],
        subject: oneLine(mail.subject),
        text: mail.lines.filter((line): line is string => typeof line === "string").join("\n"),
        ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
        ...(mail.ics ? { attachments: [{ filename: "invite.ics", content: Buffer.from(mail.ics, "utf8").toString("base64") }] } : {}),
      }),
    });
    if (response.ok) return "sent";
    console.error("[mail] refused by the provider with status", response.status);
    return "failed";
  } catch (error) {
    // No answer. The key makes trying again safe.
    console.error("[mail]", error instanceof Error ? error.name : "error");
    return "failed";
  }
}
