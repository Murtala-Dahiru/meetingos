/**
 * Diagnostic: run the full dev-provider pipeline on a scratch database and
 * inspect what the derived layers actually produced.
 */
process.env.DATABASE_URL = `file:/tmp/diag-${Date.now()}.db`;
process.env.APP_ENCRYPTION_KEY ||= "dGVzdC1vbmx5LWVuY3J5cHRpb24ta2V5LWNoYW5nZWQtdG8tMzItYnl0ZXMhIQ==";

const { execSync } = require("node:child_process");
execSync("npx prisma migrate deploy", { stdio: "pipe" });

async function main() {
  const { prisma } = await import("../src/lib/server/db");
  const { hashPassword } = await import("../src/lib/server/crypto");
  const { connectDevAccount } = await import("../src/lib/server/inbox/accounts");

  const user = await prisma.user.create({
    data: { email: `diag-${Date.now()}@test.local`, name: "Diag User", passwordHash: hashPassword("diag-pass-123") },
  });
  const result = await connectDevAccount(user.id);
  console.log("connect ok:", result.ok, "upserted:", result.sync.upserted);

  const signalCount = await prisma.prioritySignal.count();
  console.log("priority signals total:", signalCount);

  const meridian = await prisma.conversation.findFirst({
    where: { subject: { contains: "Meridian" } },
    include: { messages: { include: { participants: true } } },
  });
  console.log("meridian found:", Boolean(meridian));
  if (meridian) {
    console.log("meridian messages:", meridian.messages.length);
    for (const message of meridian.messages) {
      const from = message.participants.find((p) => p.role === "from");
      console.log(
        " -",
        message.isFromOwner ? "OWNER" : "OTHER",
        from?.emailAddress,
        "words:",
        message.bodyPlain.split(/\s+/).length,
        "has ?:",
        message.bodyPlain.includes("?"),
      );
    }
  }

  const followUpCount = await prisma.followUp.count();
  console.log("follow-ups total:", followUpCount);

  const signals = await prisma.prioritySignal.findMany({ take: 8, select: { kind: true, detail: true } });
  console.log("sample signals:", JSON.stringify(signals, null, 1));

  await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error("DIAG FAILED:", error);
  process.exit(1);
});
