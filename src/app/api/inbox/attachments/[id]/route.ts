import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";
import { describeProviderError, ProviderError } from "@/lib/server/inbox/providers/errors";
import { readAttachment } from "@/lib/server/inbox/operations";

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
    include: { message: { include: { connectedAccount: true } } },
  });
  if (!attachment) {
    return NextResponse.json({ ok: false, message: "Attachment not found." }, { status: 404 });
  }

  let content: Buffer;
  try {
    content = await readAttachment(attachment);
  } catch (error) {
    const retryable = error instanceof ProviderError && error.retryable;
    return NextResponse.json(
      {
        ok: false,
        message: error instanceof ProviderError ? describeProviderError(error) : "This attachment is no longer available.",
      },
      { status: retryable ? 503 : 410 },
    );
  }

  const url = new URL(request.url);
  // SVG can carry scripts, so it is only ever downloaded.
  const wantsInline =
    url.searchParams.get("inline") === "1" && /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i.test(attachment.mimeType);
  const fallbackName = attachment.filename.replace(/[^\w.\- ]+/g, "_") || "attachment";

  await writeAudit({
    userId: user.id,
    action: "attachment.download",
    targetType: "attachment",
    targetId: attachment.id,
    metadata: { inline: wantsInline },
  });

  // In pieces: Vercel refuses an answer of more than 4.5 MB in one.
  const pieces = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < content.byteLength; at += 256 * 1024) controller.enqueue(new Uint8Array(content.subarray(at, at + 256 * 1024)));
      controller.close();
    },
  });
  return new NextResponse(pieces, {
    headers: {
      "Content-Type": wantsInline ? attachment.mimeType : "application/octet-stream",
      "Content-Disposition": `${wantsInline ? "inline" : "attachment"}; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(attachment.filename).replace(/['()*]/g, "_")}`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Length": String(content.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
