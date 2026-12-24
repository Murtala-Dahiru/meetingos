import { prisma } from "@/lib/server/db";
import { confirmFollowUp } from "@/lib/server/inbox/operations";
import { updateFollowUp } from "@/lib/server/people/followups";
import { readBody, refuse, reply, signedIn } from "@/lib/server/people/http";
import { followUpPatchSchema } from "@/lib/server/people/model";

const date = (value: string | null | undefined) => (value === undefined ? undefined : value === null ? null : new Date(value));

/** Changes the one follow-up record that Inbox, Home and People share. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, denied } = await signedIn("people-ops", 120);
  if (denied) return denied;
  const body = await readBody(request, followUpPatchSchema);
  if (body.denied) return body.denied;
  const { dueAt, reminderAt, snoozedUntil, ...rest } = body.data;
  if (rest.status === "snoozed" && !(snoozedUntil && new Date(snoozedUntil) > new Date())) return refuse(400, "Choose a later time.", "invalid");
  const id = (await params).id;
  const record = await prisma.followUp.findFirst({ where: { id, userId: user.id }, select: { origin: true } });
  if (record?.origin === "ai-suggested" && rest.status === "open") return reply(await asResult(confirmFollowUp(user.id, id)));
  return reply(await asResult(updateFollowUp(user.id, id, { ...rest, dueAt: date(dueAt), reminderAt: date(reminderAt), snoozedUntil: date(snoozedUntil) })));
}

const asResult = async (outcome: ReturnType<typeof updateFollowUp>) => {
  const result = await outcome;
  return result.ok ? { ok: true as const } : { ok: false as const, code: result.code, message: result.message };
};
