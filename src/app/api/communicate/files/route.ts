import { beginUpload } from "@/lib/server/communicate/files";
import { route } from "@/lib/server/communicate/http";
import { uploadSchema } from "@/lib/server/communicate/schemas";

/** POST: permission to upload one file straight to storage. */
export const POST = route({ bucket: "upload", limit: 60, body: uploadSchema }, ({ ctx, body }) => beginUpload(ctx.user, body.conversationId, body));
