import { cronAllowed } from "@/lib/server/cron";
import { checkServices } from "@/lib/server/service-check";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** For the owner: which outside services accept this server's settings. `node scripts/check-services.mjs <site>` shows it. */
export async function GET(request: Request) {
  const refused = cronAllowed(request);
  if (refused) return refused;
  return Response.json({ ok: true, services: await checkServices() }, { headers: { "Cache-Control": "no-store" } });
}
