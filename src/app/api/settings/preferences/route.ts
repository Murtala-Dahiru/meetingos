import { NextResponse } from "next/server";
import { readBody, refuse, signedIn } from "@/lib/server/people/http";
import { noTable, preferencesPatch, savePreferences } from "@/lib/server/settings/preferences";

/** Changes some of the caller's own preferences. There is no way to name another account. */
export async function PATCH(request: Request) {
  const { user, denied } = await signedIn("account-preferences", 120);
  if (denied) return denied;
  const body = await readBody(request, preferencesPatch);
  if (body.denied) return body.denied;
  try {
    return NextResponse.json({ ok: true, preferences: await savePreferences(user.id, body.data) });
  } catch (error) {
    if (noTable(error)) return refuse(503, "Settings can't be saved yet. The database has to be updated first.", "unavailable");
    throw error;
  }
}
