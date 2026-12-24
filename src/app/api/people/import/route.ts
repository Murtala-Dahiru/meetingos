import { NextResponse } from "next/server";
import { z } from "zod";
import { isAddressBook, markImported } from "@/lib/server/people/address-books";
import { readBody, refuse, signedIn } from "@/lib/server/people/http";
import { commitImport, guessMapping, IMPORT_FIELDS, IMPORT_SOURCES, MAX_ROWS, parsePeople, planImport } from "@/lib/server/people/import-export";

export const maxDuration = 300;

const schema = z.object({
  /** "read" returns the columns, "plan" what would happen, "commit" does it. */
  action: z.enum(["read", "plan", "commit"]),
  csv: z.string().min(1, "The file is empty.").max(2_000_000, "The file is larger than 2 MB."),
  mapping: z.partialRecord(z.enum(IMPORT_FIELDS), z.number().int().min(0).max(200)).default({}),
  mode: z.enum(["new-only", "fill", "replace"]).default("fill"),
  source: z.enum(IMPORT_SOURCES).default("import"),
});

export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-import", 20);
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.denied) return body.denied;
  const { action, csv, mapping, mode, source } = body.data;
  const [headers, ...rows] = parsePeople(csv);
  if (!headers || rows.length === 0) return refuse(400, "The file needs a header line and at least one person.", "invalid");
  if (rows.length > MAX_ROWS) return refuse(400, `The file has ${rows.length} people. Import at most ${MAX_ROWS} at a time.`, "invalid");
  if (action === "read") return NextResponse.json({ ok: true, headers, sample: rows.slice(0, 3), total: rows.length, mapping: guessMapping(headers) });
  if (mapping.email === undefined) return refuse(400, "Choose the column with the email address.", "invalid");
  if (action === "plan") return NextResponse.json({ ok: true, rows: (await planImport(user.id, user.email, rows, mapping)).map((item) => item.row) });
  const result = await commitImport(user.id, user.email, rows, mapping, mode, source);
  if (isAddressBook(source)) await markImported(user.id, source);
  return NextResponse.json({ ok: true, result });
}
