import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { commitImport, parseCsv, planImport } from "@/lib/server/people/import-export";

/**
 * CSV import — two-phase: "plan" (parse + validate + duplicate-check, nothing
 * written) then "commit" (apply with the user-confirmed mode). Nothing is
 * ever silently overwritten.
 */

const planSchema = z.object({
  action: z.literal("plan"),
  csv: z.string().min(1).max(2_000_000),
  mapping: z.object({
    name: z.string().default(""),
    email: z.string().default(""),
    title: z.string().optional(),
    organization: z.string().optional(),
    phone: z.string().optional(),
    location: z.string().optional(),
  }),
});

const commitSchema = z.object({
  action: z.literal("commit"),
  csv: z.string().min(1).max(2_000_000),
  mapping: planSchema.shape.mapping,
  mode: z.enum(["new-only", "new-and-update"]),
});

const schema = z.union([planSchema, commitSchema]);

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-import:${user.id}`, 12, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Invalid import request." }, { status: 400 });

  const parsedCsv = parseCsv(parsed.data.csv, 500);
  if (!parsedCsv.rows.length) {
    return NextResponse.json({ ok: false, message: "No data rows found in the file." }, { status: 400 });
  }
  if (!parsed.data.mapping.email) {
    return NextResponse.json({ ok: false, message: "Map at least the email column first." }, { status: 400 });
  }

  if (parsed.data.action === "plan") {
    const rows = await planImport(user.id, parsed.data.mapping, parsedCsv.rows);
    return NextResponse.json({
      ok: true,
      headers: parsedCsv.headers,
      rows,
      summary: {
        total: rows.length,
        new: rows.filter((r) => r.status === "valid-new").length,
        updates: rows.filter((r) => r.status === "valid-update").length,
        invalid: rows.filter((r) => r.status === "invalid").length,
        inFileDuplicates: rows.filter((r) => r.status === "duplicate-in-file").length,
      },
    });
  }

  const result = await commitImport(user.id, parsed.data.mapping, parsedCsv.rows, parsed.data.mode);
  return NextResponse.json({ ok: true, result });
}
