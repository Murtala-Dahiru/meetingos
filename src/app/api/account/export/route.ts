import { signedIn } from "@/lib/server/people/http";
import { exportAccount } from "@/lib/server/settings/account";

export const maxDuration = 60;

/** The caller's own data as one JSON file. */
export async function GET() {
  const { user, denied } = await signedIn("account-export", 3);
  if (denied) return denied;
  const data = await exportAccount(user);
  return new Response(JSON.stringify(data, (_key, value) => (typeof value === "bigint" ? value.toString() : value), 2), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="meetingos-${new Date().toISOString().slice(0, 10)}.json"`, "Cache-Control": "private, no-store" },
  });
}
