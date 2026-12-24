import { NextResponse } from "next/server";
import { MAX_PHOTO_BYTES } from "@/lib/server/communicate/photos";
import { requireTenant, respond, throttle } from "@/lib/server/orgs/http";
import { refuse } from "@/lib/server/people/http";
import { openLogo, removeLogo, setLogo } from "@/lib/server/settings/organization";

type Params = { params: Promise<{ id: string }> };

/** For members. The address changes with the picture, so the browser may keep it. */
export async function GET(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const logo = await openLogo(ctx.user.id, (await params).id);
  if (!logo) return refuse(404, "There is no logo.", "not-found");
  const stored = await fetch(logo.link, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!stored?.ok) return refuse(503, "The logo can't be loaded right now.", "unavailable");
  return new Response(stored.body, {
    headers: {
      "Content-Type": logo.mimeType,
      "Cache-Control": new URL(request.url).searchParams.get("v") === logo.version ? "private, max-age=604800, immutable" : "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      Vary: "Cookie",
    },
  });
}

export async function PUT(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_PHOTO_BYTES) return refuse(400, "The picture is too large.", "invalid");
  return respond(await setLogo(ctx.user.id, (await params).id, new Uint8Array(await request.arrayBuffer()), (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase()));
}

export async function DELETE(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  return blocked ?? respond(await removeLogo(ctx.user.id, (await params).id));
}
