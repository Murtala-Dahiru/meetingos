type Env = Record<string, string | undefined>;

const LOCAL = /^\w+:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i;

/**
 * Settings copied from somebody's own computer to Vercel point at that
 * computer: links in emails and invitations lead every reader to their own
 * machine, and calls wait for a server nobody can reach. On Vercel the site
 * knows its address, and a local video server is the same as none.
 *
 * Runs before anything reads the settings, when the app is built
 * (next.config.ts) and when it starts (instrumentation.ts). Says what it did.
 */
export function correctHostedSettings(env: Env): string[] {
  if (env.VERCEL !== "1") return [];
  const done: string[] = [];
  if (!env.APP_URL || LOCAL.test(env.APP_URL)) {
    const host = env.VERCEL_ENV === "production" ? env.VERCEL_PROJECT_PRODUCTION_URL : (env.VERCEL_BRANCH_URL ?? env.VERCEL_URL);
    if (host) {
      env.APP_URL = `https://${host}`;
      done.push("APP_URL is missing or points to a local computer. The address Vercel gave this site is used instead.");
    }
  }
  if (env.LIVEKIT_URL && LOCAL.test(env.LIVEKIT_URL)) {
    delete env.LIVEKIT_URL;
    done.push("LIVEKIT_URL points to a local computer, so video counts as not set up.");
  }
  return done;
}
