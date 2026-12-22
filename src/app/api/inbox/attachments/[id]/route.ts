import { promises as fs } from "node:fs";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";

/**
 * Attachment download with strict authorization (Part 8): the attachment is
 * only reachable through its message → conversation → owning user. Inline
 * serving is restricted to image types; everything else forces a download,
 * and HTML-ish types are neutralized to text/plain so a stored attachment can
 * never execute in the app's origin.
 */

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in to access attachments." }, { status: 401 });
  }

  const { id } = await context.params;
  const attachment = await prisma.attachment.findFirst({
    where: { id, message: { conversation: { userId: user.id } } },
    include: { message: { include: { conversation: { select: { id: true } } } } },
  });
  if (!attachment) {
    return NextResponse.json({ ok: false, message: "Attachment not found." }, { status: 404 });
  }

  let content: Buffer;
  try {
    content = await fs.readFile(attachment.storageKey);
  } catch {
    return NextResponse.json({ ok: false, message: "Attachment content is missing." }, { status: 410 });
  }

  const url = new URL(request.url);
  const wantsInline = url.searchParams.get("inline") === "1" && attachment.mimeType.startsWith("image/");

  const safeMime = attachment.mimeType.startsWith("image/")
    ? attachment.mimeType
    : attachment.mimeType === "application/pdf"
      ? attachment.mimeType
      : "text/plain";

  await writeAudit({
    userId: user.id,
    action: "attachment.download",
    targetType: "attachment",
    targetId: attachment.id,
    metadata: { inline: wantsInline },
  });

  return new NextResponse(new Uint8Array(content), {
    headers: {
      "Content-Type": wantsInline ? safeMime : "application/octet-stream",
      "Content-Disposition": `${wantsInline ? "inline" : "attachment"}; filename="${attachment.filename.replace(/[^\w.\- ]+/g, "_")}"`,
      "Content-Length": String(content.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
