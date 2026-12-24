import { prisma } from "@/lib/server/db";
import { mailServiceReady, sendServiceMail } from "@/lib/server/mail/service";
import { sharedRateLimit } from "@/lib/server/shared-rate-limit";
import type { InvitationView } from "./service";

const MAILS_A_DAY = 200;

/** Mails the link. "manual": the app has no mail service, so the admin passes the link on. */
export async function mailOrganizationInvitation(
  inviter: { id: string; name: string; email: string },
  organizationId: string,
  invitation: Pick<InvitationView, "id" | "email" | "role" | "expiresAt">,
  inviteUrl: string,
): Promise<"sent" | "failed" | "manual"> {
  if (!mailServiceReady()) return "manual";
  if (!(await sharedRateLimit(`service-mail:org:${organizationId}`, MAILS_A_DAY, 86_400_000))) return "failed";
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
  const name = organization?.name ?? "an organization";
  const outcome = await sendServiceMail({
    to: invitation.email,
    subject: `${inviter.name} invited you to ${name} on MeetingOS`,
    key: `org-invitation-${invitation.id}`,
    fromName: `${inviter.name} via MeetingOS`,
    replyTo: inviter.email,
    lines: [
      "Hello,",
      "",
      `${inviter.name} invited you to join ${name} on MeetingOS as ${invitation.role === "member" ? "a member" : `an ${invitation.role}`}.`,
      "",
      "Open this link to accept. You can sign up with this address if you don't have an account:",
      inviteUrl,
      "",
      `The link works once, for ${invitation.email} only, until ${invitation.expiresAt.slice(0, 10)}. If you don't know ${inviter.name}, ignore this message.`,
    ],
  });
  return outcome === "sent" ? "sent" : "failed";
}
