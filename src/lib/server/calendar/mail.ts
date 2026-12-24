import { prisma } from "@/lib/server/db";
import { randomKey } from "@/lib/server/crypto";
import { sendDraft } from "@/lib/server/inbox/operations";
import { mailServiceReady, sendServiceMail } from "@/lib/server/mail/service";
import { sharedRateLimit } from "@/lib/server/shared-rate-limit";

/**
 * Calendar mail goes out through the user's own connected mailbox, or, for
 * people without one, through the app's mail service if there is one. "sent"
 * means the mail provider accepted it, nothing more: delivery to the inbox of
 * the recipient is outside our knowledge and is never claimed. "sample" means
 * the development mailbox took it: the message never left this app.
 * "unconfirmed" means the provider never answered, so it may have gone out:
 * nothing sends it again on its own.
 */
export type MailOutcome = "sent" | "sample" | "failed" | "no-account" | "unconfirmed";

export async function mailAccountFor(userId: string) {
  const accounts = await prisma.connectedAccount.findMany({
    where: { userId, status: { in: ["connected", "syncing", "error"] } },
    orderBy: { createdAt: "asc" },
  });
  return accounts.find((account) => account.provider !== "dev") ?? accounts[0] ?? null;
}

/** The app's own address must not become a way to mail strangers in bulk. */
const SERVICE_MAILS_A_DAY = 200;

/** Whether anything can be mailed for this person at all. */
export const canMailFor = async (userId: string): Promise<boolean> => mailServiceReady() || (await mailAccountFor(userId)) !== null;

async function sendThroughService(userId: string, message: Parameters<typeof sendCalendarMail>[1]): Promise<MailOutcome> {
  const sender = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
  if (!sender || !(await sharedRateLimit(`service-mail:${userId}`, SERVICE_MAILS_A_DAY, 86_400_000))) return "failed";
  return sendServiceMail({ ...message, key: `calendar-${randomKey(16)}`, fromName: `${sender.name} via MeetingOS`, replyTo: sender.email });
}

export async function sendCalendarMail(
  userId: string,
  message: { to: string; subject: string; lines: (string | null | undefined | false)[]; ics?: string },
): Promise<MailOutcome> {
  const account = await mailAccountFor(userId);
  // A sample mailbox reaches nobody, so the service goes before it.
  if ((!account || account.provider === "dev") && mailServiceReady()) return sendThroughService(userId, message);
  if (!account) return "no-account";
  const draft = await prisma.draft.create({
    data: {
      userId,
      connectedAccountId: account.id,
      composeKind: "to",
      toAddresses: JSON.stringify([message.to]),
      subject: message.subject,
      bodyPlain: message.lines.filter((line): line is string => typeof line === "string").join("\n"),
      sendKey: `calendar-${randomKey(12)}`,
    },
  });
  const result = await sendDraft(userId, draft.id, {
    attachments: message.ics
      ? [{ filename: "invite.ics", mimeType: "text/calendar", content: Buffer.from(message.ics, "utf8") }]
      : undefined,
  });
  if (!result.ok) return result.code === "unconfirmed" ? "unconfirmed" : "failed";
  return account.provider === "dev" ? "sample" : "sent";
}
