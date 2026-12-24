import type { EmailProviderAdapter } from "@/lib/inbox/providers/types";
import { devAdapter } from "@/lib/inbox/providers/dev/adapter";
import { gmailAdapter } from "@/lib/server/inbox/providers/gmail";
import { outlookAdapter } from "@/lib/server/inbox/providers/outlook";

const ADAPTERS: Record<string, EmailProviderAdapter> = {
  dev: devAdapter,
  gmail: gmailAdapter,
  outlook: outlookAdapter,
};

export function getAdapter(provider: string): EmailProviderAdapter {
  const adapter = ADAPTERS[provider];
  if (!adapter) throw new Error(`Unknown mail provider "${provider}"`);
  return adapter;
}
