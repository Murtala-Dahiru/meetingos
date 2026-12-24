import { AI_LANGUAGES } from "@/lib/server/ai/gateway";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { prisma } from "@/lib/server/db";

/**
 * /api/ai/preferences — per-user AI preferences (GET/PATCH) and AI activity
 * history (GET ?activity=1). Explicit settings only; the memory master
 * switch also gates retrieval everywhere.
 */

const patchSchema = z.object({
  responseLength: z.enum(["concise", "standard", "detailed"]).optional(),
  briefingStyle: z.enum(["bullets", "narrative", "hybrid"]).optional(),
  language: z.string().refine((value) => Object.hasOwn(AI_LANGUAGES, value)).optional(),
  memoryEnabled: z.boolean().optional(),
});

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const [prefs, activity, budgetUsedToday] = await Promise.all([
    prisma.aiPreference.findUnique({ where: { userId: user.id } }),
    prisma.aiActivity.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.aiUsageLog.count({
      where: { userId: user.id, createdAt: { gte: startOfDay() } },
    }),
  ]);
  return NextResponse.json({
    ok: true,
    preferences: prefs ?? {
      responseLength: "standard",
      briefingStyle: "bullets",
      language: "en",
      memoryEnabled: true,
    },
    activity: activity.map((a) => ({
      id: a.id,
      feature: a.feature,
      action: a.action,
      detail: safeJson(a.detailJson),
      createdAt: a.createdAt,
    })),
    usageToday: budgetUsedToday,
  });
}

export async function PATCH(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid preferences." }, { status: 400 });
  }
  const prefs = await prisma.aiPreference.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...parsed.data },
    update: { ...parsed.data },
  });
  await prisma.aiActivity.create({
    data: {
      userId: user.id,
      feature: "memory",
      action: "preferences-updated",
      detailJson: JSON.stringify(parsed.data),
    },
  }).catch(() => {});
  return NextResponse.json({ ok: true, preferences: prefs });
}

function startOfDay(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function safeJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
