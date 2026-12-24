import { z } from "zod";
import { dismissDuplicate, executeMerge, previewMerge, revertMerge } from "@/lib/server/people/duplicates";
import { readBody, reply, signedIn } from "@/lib/server/people/http";

const id = z.string().min(1).max(64);
const pair = { survivorId: id, mergedId: id };
const side = z.enum(["survivor", "merged"]).optional();
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), ...pair }),
  z.object({ action: z.literal("execute"), ...pair, choices: z.object({ name: side, title: side, phone: side, location: side, website: side }).default({}) }),
  z.object({ action: z.literal("dismiss"), ...pair }),
  z.object({ action: z.literal("revert"), mergeId: id }),
]);

/** Looks at, makes or undoes a merge. Nothing here runs without a person asking. */
export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-merge", 40);
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.denied) return body.denied;
  const input = body.data;
  switch (input.action) {
    case "preview":
      return reply(await previewMerge(user.id, input.survivorId, input.mergedId));
    case "execute":
      return reply(await executeMerge(user.id, input.survivorId, input.mergedId, input.choices));
    case "dismiss":
      return reply(await dismissDuplicate(user.id, input.survivorId, input.mergedId));
    case "revert":
      return reply(await revertMerge(user.id, input.mergeId));
  }
}
