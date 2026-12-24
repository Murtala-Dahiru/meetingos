/** Settings that are missing or dangerous on a public server. Names only, never values. */
export function startupProblems(env: Record<string, string | undefined>): string[] {
  const problems: string[] = [];
  for (const name of ["DATABASE_URL", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "APP_ENCRYPTION_KEY", "APP_URL"]) {
    if (!env[name]) problems.push(`${name} is not set. MeetingOS can't work without it.`);
  }
  // A production build on somebody's own computer is not a public server.
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(env.APP_URL ?? "");
  if (local) return problems;
  if (env.APP_URL && !env.APP_URL.startsWith("https://")) problems.push("APP_URL is not an https address. Camera, microphone and sign-in need https.");
  if (env.DEMO_MODE_ENABLED === "true") problems.push("DEMO_MODE_ENABLED is on. Anybody can sign in to the shared sample account.");
  if (!env.CRON_SECRET) problems.push("CRON_SECRET is not set. Reminders, sync and scheduled mail only run while somebody has MeetingOS open.");
  if (!env.LIVEKIT_URL || /localhost|127\.0\.0\.1/.test(env.LIVEKIT_URL)) problems.push("LIVEKIT_URL is missing or points to this computer. Nobody outside can join a call.");
  if (!env.MAIL_API_KEY || !env.MAIL_FROM) problems.push("MAIL_API_KEY or MAIL_FROM is not set. MeetingOS sends no email of its own.");
  if (!env.SUPPORT_EMAIL) problems.push("SUPPORT_EMAIL is not set. The support page names no way to reach you.");
  return problems;
}
