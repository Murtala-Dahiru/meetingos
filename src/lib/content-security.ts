import { createHash } from "node:crypto";
import { DISPLAY_SCRIPT } from "@/lib/display-script";

/**
 * What a page may load and run (Content-Security-Policy). If somebody ever got
 * a script into a page, the browser would refuse to run it, and refuse to send
 * anything to another site.
 *
 * Pages of the signed-in app and of meetings are made for each request, so
 * their scripts carry a number used once. The public pages are built ahead and
 * can't; there, inline scripts stay allowed, but still none from other sites.
 */

const displayScript = `'sha256-${createHash("sha256").update(DISPLAY_SCRIPT).digest("base64")}'`;

const originOf = (address: string | undefined): string | null => {
  try {
    return address ? new URL(address).origin : null;
  } catch {
    return null;
  }
};
/** An address and its WebSocket twin. */
const both = (address: string | undefined): string[] => {
  const origin = originOf(address?.replace(/^ws/, "http"));
  return origin ? [origin, origin.replace(/^http/, "ws")] : [];
};

export interface PolicyOptions {
  nonce: string | null;
  /** Booking pages may be shown inside other sites. */
  embeddable: boolean;
  env: { supabaseUrl?: string; livekitUrl?: string; development?: boolean };
}

export function contentSecurityPolicy({ nonce, embeddable, env }: PolicyOptions): string {
  const supabase = both(env.supabaseUrl);
  const media = both(env.livekitUrl);
  // LiveKit's cloud sends browsers on to a server near them.
  if (media.some((origin) => origin.endsWith(".livekit.cloud"))) media.push("https://*.livekit.cloud", "wss://*.livekit.cloud");
  const script = nonce ? ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", displayScript] : ["'self'", "'unsafe-inline'"];
  // React's development build needs eval; the whiteboard's font code needs WebAssembly.
  script.push(env.development ? "'unsafe-eval'" : "'wasm-unsafe-eval'");
  const rules: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": script,
    // Styles are set on elements all over (positions, colours of people), which only this allows.
    "style-src": ["'self'", "'unsafe-inline'"],
    // Pictures in mail come from anywhere, after the reader agreed to load them.
    "img-src": ["'self'", "data:", "blob:", "https:", "http:"],
    "font-src": ["'self'", "data:"],
    "media-src": ["'self'", "blob:", "data:", ...supabase.slice(0, 1)],
    "connect-src": ["'self'", "blob:", "data:", ...supabase, ...media, ...(env.development ? ["ws:"] : [])],
    "worker-src": ["'self'", "blob:"],
    "frame-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    ...(embeddable ? {} : { "frame-ancestors": ["'self'"] }),
  };
  return Object.entries(rules).map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");
}
