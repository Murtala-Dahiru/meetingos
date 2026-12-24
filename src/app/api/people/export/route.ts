import { signedIn } from "@/lib/server/people/http";
import { exportContactsCsv, exportContactsVCard } from "@/lib/server/people/import-export";

/** The user's own contact fields as a file. Notes, messages and meetings are not in it. */
export async function GET(request: Request) {
  const { user, denied } = await signedIn("people-export", 10);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  const options = { archived: query.get("archived") === "1", tagId: query.get("tag"), organizationId: query.get("org") };
  const vcard = query.get("format") === "vcard";
  return new Response(vcard ? await exportContactsVCard(user.id, options) : await exportContactsCsv(user.id, options), {
    headers: {
      "Content-Type": `${vcard ? "text/vcard" : "text/csv"}; charset=utf-8`,
      "Content-Disposition": `attachment; filename="people-${new Date().toISOString().slice(0, 10)}.${vcard ? "vcf" : "csv"}"`,
      "Cache-Control": "no-store",
    },
  });
}
