import { NextResponse } from "next/server";
import { getTenantContext, type TenantContext } from "@/lib/server/tenant";
import { limited } from "@/lib/server/auth-http";
import type { OrgResult } from "@/lib/server/orgs/service";

const STATUS: Record<string, number> = { "not-found": 404, forbidden: 403, invalid: 400, conflict: 409, expired: 410 };

/** Serializes a service result. */
export function respond<T>(result: OrgResult<T>, okStatus = 200) {
  if (result.ok) return NextResponse.json({ ok: true, data: result.data ?? null }, { status: okStatus });
  return NextResponse.json({ ok: false, code: result.code, message: result.message }, { status: STATUS[result.code] ?? 400 });
}

/** Signed-in tenant context, or a 401 response. */
export async function requireTenant(): Promise<TenantContext | NextResponse> {
  const ctx = await getTenantContext();
  if (!ctx) return NextResponse.json({ ok: false, code: "unauthorized", message: "Sign in." }, { status: 401 });
  return ctx;
}

/** Per-user write throttle for organization administration. */
export function throttle(request: Request, userId: string) {
  return limited(request, `org-admin:${userId}`, 60);
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
