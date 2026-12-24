import { after, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { pushConfigured, recordEvent, verifyGooglePush } from "@/lib/server/inbox/providers/watch";
import { runSync } from "@/lib/server/inbox/sync";

export const maxDuration = 60;

const envelope = z.object({ message: z.object({ data: z.string(), messageId: z.string().min(1).max(200) }) });
const notification = z.object({ emailAddress: z.string().min(3) });

/** Google Pub/Sub push endpoint. Answers the same for known and unknown mailboxes. */
export async function POST(request: Request) {
  if (!pushConfigured("gmail")) return new NextResponse(null, { status: 404 });
  const genuine = await verifyGooglePush(request.headers.get("authorization"), {
    audience: process.env.GMAIL_PUSH_AUDIENCE!,
    serviceAccount: process.env.GMAIL_PUSH_SERVICE_ACCOUNT!,
  }).catch(() => null);
  if (genuine === null) return new NextResponse(null, { status: 503 }); // Pub/Sub delivers again
  if (!genuine) return new NextResponse(null, { status: 401 });

  const body = envelope.safeParse(await request.json().catch(() => null));
  if (!body.success) return new NextResponse(null, { status: 204 });
  let payload: unknown = null;
  try {
    payload = JSON.parse(Buffer.from(body.data.message.data, "base64").toString("utf8"));
  } catch {
    // handled below
  }
  const parsed = notification.safeParse(payload);
  if (!parsed.success) return new NextResponse(null, { status: 204 });

  const accounts = await prisma.connectedAccount.findMany({
    where: {
      provider: "gmail",
      emailAddress: parsed.data.emailAddress.toLowerCase(),
      status: { in: ["connected", "syncing", "error"] },
    },
  });
  if (accounts.length > 0 && (await recordEvent("gmail", body.data.message.messageId, null))) {
    after(() => Promise.all(accounts.map((account) => runSync(account, "incremental"))));
  }
  return new NextResponse(null, { status: 204 });
}
