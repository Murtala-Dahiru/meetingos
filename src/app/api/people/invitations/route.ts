import { NextResponse } from "next/server";
import { z } from "zod";
import { readBody, reply, signedIn } from "@/lib/server/people/http";
import { answerInvitation, confirmInvitation, disconnect, inviteToConnect, listInvitations, resendInvitation, withdrawInvitation } from "@/lib/server/people/invitations";
import { resolvePerson } from "@/lib/server/people/person";

const id = z.string().min(1).max(64);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), ref: z.string().min(1).max(330), name: z.string().trim().max(120).optional(), message: z.string().trim().max(500).default(""), send: z.boolean().default(false) }),
  z.object({ action: z.literal("resend"), id, send: z.boolean().default(false) }),
  z.object({ action: z.literal("withdraw"), id }),
  z.object({ action: z.literal("confirm"), id, yes: z.boolean() }),
  z.object({ action: z.literal("answer"), id: id.optional(), token: z.string().min(20).max(100).optional(), accept: z.boolean() }),
  z.object({ action: z.literal("disconnect"), ref: z.string().min(1).max(330) }),
]);

export async function GET() {
  const { user, denied } = await signedIn("people-invitations", 60);
  return denied ?? NextResponse.json({ ok: true, ...(await listInvitations(user)) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-invite", 30);
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.denied) return body.denied;
  const input = body.data;
  switch (input.action) {
    case "invite":
      return reply(await inviteToConnect(user, input.ref, input));
    case "resend":
      return reply(await resendInvitation(user, input.id, input.send));
    case "withdraw":
      return reply(await withdrawInvitation(user, input.id));
    case "confirm":
      return reply(await confirmInvitation(user, input.id, input.yes));
    case "answer":
      return reply(input.token ? await answerInvitation(user, { token: input.token }, input.accept) : await answerInvitation(user, { id: input.id ?? "-" }, input.accept));
    case "disconnect": {
      const account = (await resolvePerson(user, input.ref))?.account;
      return reply(account ? await disconnect(user, account.user.id) : { ok: false, code: "not-found", message: "Person not found." });
    }
  }
}
