import { promises as fs } from "node:fs";
import path from "node:path";
import type { AdapterThread } from "@/lib/inbox/providers/types";
import {
  materializeDevMailbox,
  type DevOwner,
} from "@/lib/inbox/providers/dev/fixtures";

/**
 * The development provider's "remote" mailbox (Part 3.1).
 *
 * The dev provider has no third-party API, so its remote side is a JSON file
 * under .data/dev-mailbox/ — one per connected account. It behaves like a
 * real remote: the sync engine pulls from it, sends append to it, and
 * changes get picked up incrementally by revision cursor. Content inside is
 * fixture/sample data (see fixtures.ts).
 */

const STORE_DIR = path.join(process.cwd(), ".data", "dev-mailbox");

export interface DevRemoteState {
  /** Monotonic mailbox revision — the incremental cursor basis. */
  revision: number;
  threads: AdapterThread[];
  /** Index of the next incoming template to simulate (round-robin). */
  nextTemplate: number;
}

function storePath(connectedAccountId: string): string {
  // Account ids are server-generated cuids — no path traversal surface.
  return path.join(STORE_DIR, `${connectedAccountId}.json`);
}

async function ensureDir(): Promise<void> {
  await fs.mkdir(STORE_DIR, { recursive: true });
}

export async function loadDevRemote(
  account: { connectedAccountId: string; owner: DevOwner },
): Promise<DevRemoteState> {
  await ensureDir();
  try {
    const raw = await fs.readFile(storePath(account.connectedAccountId), "utf8");
    const parsed = JSON.parse(raw) as DevRemoteState;
    if (typeof parsed.revision === "number" && Array.isArray(parsed.threads)) {
      return parsed;
    }
  } catch {
    // Missing or corrupt file — (re)materialize below.
  }
  const fresh = materializeDevMailbox(account.owner, new Date());
  const state: DevRemoteState = { revision: 1, threads: fresh.threads, nextTemplate: 0 };
  await saveDevRemote(account.connectedAccountId, state);
  return state;
}

export async function saveDevRemote(connectedAccountId: string, state: DevRemoteState): Promise<void> {
  await ensureDir();
  await fs.writeFile(storePath(connectedAccountId), JSON.stringify(state), "utf8");
}

/**
 * Appends a thread (or an appended message to an existing thread) as a remote
 * change: bumps the mailbox revision so incremental syncs pick it up.
 */
export async function appendRemoteThread(
  connectedAccountId: string,
  thread: AdapterThread,
  options: { mode: "new-thread" | "append-message" },
): Promise<void> {
  const state = await loadDevRemote({ connectedAccountId, owner: { name: "", email: "" } });
  state.revision += 1;
  if (options.mode === "append-message") {
    const existing = state.threads.find((item) => item.externalId === thread.externalId);
    if (existing) {
      existing.messages = thread.messages;
      existing.version = String(state.revision);
      existing.revision = state.revision;
    } else {
      thread.revision = state.revision;
      state.threads.push(thread);
    }
  } else {
    thread.revision = state.revision;
    state.threads.push(thread);
  }
  await saveDevRemote(connectedAccountId, state);
}
