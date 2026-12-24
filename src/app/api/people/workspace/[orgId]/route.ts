import { NextResponse } from "next/server";
import { z } from "zod";
import { readBody, refuse, reply, signedIn } from "@/lib/server/people/http";
import { deleteTeam, getOrgDirectory, saveTeam, setMemberTitle, setTeamMember } from "@/lib/server/people/teams";

type Params = { params: Promise<{ orgId: string }> };

const id = z.string().min(1).max(64);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("title"), userId: id, title: z.string().trim().max(120) }),
  z.object({ action: z.literal("save-team"), teamId: id.optional(), name: z.string().trim().min(1, "Enter a name for the team.").max(80), description: z.string().trim().max(300).default("") }),
  z.object({ action: z.literal("delete-team"), teamId: id }),
  z.object({ action: z.literal("seat"), teamId: id, userId: id, member: z.boolean(), isLead: z.boolean().default(false) }),
]);

/** The people of an organization the user belongs to. */
export async function GET(request: Request, { params }: Params) {
  const { user, denied } = await signedIn("people-list", 120);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  const directory = await getOrgDirectory(user.id, (await params).orgId, { q: query.get("q"), teamId: query.get("team"), role: query.get("role"), page: Number.parseInt(query.get("page") ?? "1", 10) || 1 });
  return directory ? NextResponse.json({ ok: true, ...directory }) : refuse(404, "Organization not found.", "not-found");
}

export async function POST(request: Request, { params }: Params) {
  const { user, denied } = await signedIn("people-write", 40);
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.denied) return body.denied;
  const { orgId } = await params;
  const input = body.data;
  switch (input.action) {
    case "title":
      return reply(await setMemberTitle(user.id, orgId, input.userId, input.title));
    case "save-team":
      return reply(await saveTeam(user.id, orgId, input));
    case "delete-team":
      return reply(await deleteTeam(user.id, orgId, input.teamId));
    case "seat":
      return reply(await setTeamMember(user.id, orgId, input.teamId, input.userId, input));
  }
}
