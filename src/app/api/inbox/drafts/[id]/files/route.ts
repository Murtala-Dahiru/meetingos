import { NextResponse } from "next/server";
import { z } from "zod";
import { beginDraftFile } from "@/lib/server/inbox/draft-files";
import { rateLimit } from "@/lib/server/rate-limit";
import { getSessionUser } from "@/lib/server/session";

const bodySchema = z.object({ fileName: z.string().min(1).max(300), sizeBytes: z.number().int().min(0) });

/** POST: permission to upload one file for a draft straight to storage. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in first." }, { status: 401 });
  if (!rateLimit(`inbox-files:${user.id}`, 60, 60_000).allowed) return NextResponse.json({ ok: false, message: "Too many files at once. Wait a minute." }, { status: 429 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "That file can't be added." }, { status: 400 });
  const result = await beginDraftFile(user.id, (await context.params).id, parsed.data);
  return result.ok ? NextResponse.json({ ok: true, ...result.data }) : NextResponse.json({ ok: false, message: result.message }, { status: result.status });
}
