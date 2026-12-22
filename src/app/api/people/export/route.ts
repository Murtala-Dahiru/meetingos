import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { exportContactsCsv } from "@/lib/server/people/import-export";

/**
 * CSV export of the user's own contact fields. Note bodies and source
 * message content are never included.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-export:${user.id}`, 10, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });

  const csv = await exportContactsCsv(user.id);
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="meetingos-people-${date}.csv"`,
    },
  });
}
