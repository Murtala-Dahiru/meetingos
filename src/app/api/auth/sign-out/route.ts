import { NextResponse } from "next/server";
import { destroySession, getSessionUser } from "@/lib/server/session";
import { writeAudit } from "@/lib/server/audit";

export async function POST() {
  const user = await getSessionUser().catch(() => null);
  await destroySession();
  if (user) {
    await writeAudit({ userId: user.id, action: "auth.sign-out" });
  }
  return NextResponse.json({ ok: true });
}
