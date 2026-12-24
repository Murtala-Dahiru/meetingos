import { communicateJobs } from "@/lib/server/communicate/jobs";
import { cronRoute } from "@/lib/server/cron";

export const maxDuration = 60;

/** Background work of Communicate: unanswered calls, push, forgotten uploads and retention. Call it every minute. */
export const GET = cronRoute("communicate", communicateJobs);
