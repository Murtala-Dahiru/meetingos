import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createServerSupabase } from "@/lib/server/supabase";
import { addressProved } from "@/lib/server/address-proof";
import { getSessionUser } from "@/lib/server/session";
import { writeAudit } from "@/lib/server/audit";
import { appOrigin, safeNext } from "@/lib/server/auth-http";
import { withNext } from "@/lib/safe-next";

/**
 * Landing point for every Supabase email link (sign-up confirmation, password
 * recovery, email change, magic link). Supports both PKCE (`?code=`) and the
 * token-hash template (`?token_hash=&type=`). Establishes the session in
 * HttpOnly cookies and forwards to a same-site `next` path.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = appOrigin(request);
  const next = safeNext(url.searchParams.get("next"));
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  const supabase = await createServerSupabase();
  let failed = true;
  let opened: { id: string; email?: string } | null = null;
  let otherBrowser = false;

  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    opened = data.user;
    failed = Boolean(error);
    // Supabase hands out a code after it has accepted the link. Only the browser
    // that asked for the email can turn it into a session.
    otherBrowser = error?.name === "AuthPKCECodeVerifierMissingError" || error?.code === "bad_code_verifier";
  } else if (tokenHash && type) {
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    opened = data.user;
    failed = Boolean(error);
  }

  if (failed) {
    await writeAudit({ action: "auth.callback", outcome: "denied" });
    const dest =
      next === "/reset-password"
        ? `/forgot-password?${otherBrowser ? "browser" : "expired"}=1`
        : withNext(`/sign-in?link=${otherBrowser ? "browser" : "expired"}`, next === "/onboarding" || next === "/home" ? null : next);
    return NextResponse.redirect(`${origin}${dest}`);
  }

  const user = await getSessionUser().catch(() => null);
  // The link went to this address, so whoever opened it can read its mail.
  if (user && opened?.email) await addressProved(user.id, opened.email).catch((error) => console.error("[auth] proof not saved", error instanceof Error ? error.name : "unknown"));
  await writeAudit({ userId: user?.id ?? null, action: "auth.callback", metadata: { next } });
  return NextResponse.redirect(`${origin}${next}`);
}
