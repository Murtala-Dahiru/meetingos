import { aiRoute } from "@/lib/server/inbox/ai/http";
import { getBriefing } from "@/lib/server/inbox/ai/service";

export function POST(request: Request) {
  return aiRoute(request, { key: "ai-briefing", perMinute: 6 }, (user) => getBriefing(user.id, request.signal));
}
