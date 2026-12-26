import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/server/db";
import type { ChatEvent } from "@/lib/communicate/model";
import type { Result, Viewer } from "@/lib/server/communicate/access";
import { settled, setTransport, type Address } from "@/lib/server/communicate/events";
import { setStorage, type ChatStorage } from "@/lib/server/communicate/storage";
import { sendMessage, type SendInput } from "@/lib/server/communicate/messages";

/** Two organizations, people in them, and somebody from outside. */

export type Person = Viewer & { emailVerifiedAt: Date };

export async function person(name: string, organizationId?: string, role = "member"): Promise<Person> {
  const key = randomUUID().slice(0, 8);
  const user = await prisma.user.create({ data: { name, email: `${name.toLowerCase().replace(/\W/g, "")}-${key}@example.test`, emailVerifiedAt: new Date() } });
  if (organizationId) await prisma.membership.create({ data: { userId: user.id, organizationId, role } });
  return { id: user.id, name: user.name, email: user.email, emailVerifiedAt: new Date() };
}

export const organization = (name: string) => prisma.organization.create({ data: { name: `${name} ${randomUUID().slice(0, 6)}`, personal: false } });

export async function world() {
  const [acme, rival] = await Promise.all([organization("Acme"), organization("Rival")]);
  const [olga, ben, cara, dan, gina] = await Promise.all([person("Olga Owner", acme.id, "owner"), person("Ben Member", acme.id), person("Cara Member", acme.id), person("Dan Rival", rival.id, "owner"), person("Gina Guest")]);
  return { acme, rival, olga, ben, cara, dan, gina };
}

export function must<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  return result.data;
}
export const codeOf = (result: Result<unknown>) => (result.ok ? "ok" : result.code);

export const say = async (from: Viewer, conversationId: string, body: string, more: Partial<SendInput> = {}) => must(await sendMessage(from, conversationId, { clientId: randomUUID(), body, ...more }));

/** Records news instead of sending it. */
export function listen() {
  const heard: Address[] = [];
  setTransport(async (addresses) => void heard.push(...addresses));
  return {
    heard,
    async to(person: Viewer, kind?: ChatEvent["k"]): Promise<ChatEvent[]> {
      await settled();
      return heard.filter((item) => item.to === person.id && (!kind || item.event.k === kind)).map((item) => item.event);
    },
    async clear() {
      await settled();
      heard.length = 0;
    },
  };
}

export function memoryStorage() {
  const files = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  const store: ChatStorage = {
    permitUpload: async (key) => `memory://${key}`,
    put: async (key, bytes, mimeType) => void files.set(key, { bytes, mimeType }),
    inspect: async (key) => {
      const file = files.get(key);
      return file ? { size: file.bytes.length, mimeType: file.mimeType, head: file.bytes.slice(0, 4096) } : null;
    },
    link: async (key, seconds, downloadAs) => `memory://${key}?for=${seconds}${downloadAs ? `&as=${downloadAs}` : ""}`,
    read: async (key) => {
      const file = files.get(key);
      if (!file) throw new Error("not found");
      return Buffer.from(file.bytes);
    },
    copy: async (from, to) => void files.set(to, files.get(from)!),
    remove: async (keys) => keys.forEach((key) => files.delete(key)),
  };
  setStorage(store);
  return { files, put: (url: string, bytes: Uint8Array, mimeType: string) => void files.set(url.slice("memory://".length), { bytes, mimeType }) };
}
