import { NextResponse } from "next/server";
import { completeDraftFile, removeDraftFile } from "@/lib/server/inbox/draft-files";
import { getSessionUser } from "@/lib/server/session";

type Context = { params: Promise<{ id: string }> };

async function answer(context: Context, work: typeof completeDraftFile) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in first." }, { status: 401 });
  const result = await work(user.id, (await context.params).id);
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, message: result.message }, { status: result.status });
}

/** POST: the upload is done, check it. */
export const POST = (_request: Request, context: Context) => answer(context, completeDraftFile);
export const DELETE = (_request: Request, context: Context) => answer(context, removeDraftFile);
