import type { ContactConnection } from "@prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { consumeState, exchangeCode, fetchProfile, missingScopes, oauthConfigured, refreshTokens, revokeGrant, type ContactsOAuthId, type TokenSet } from "@/lib/server/inbox/providers/oauth";
import { fail, type Result } from "./model";
import type { CardPerson } from "./vcard";

/**
 * Address books at Google and Microsoft: a permission of its own, to read
 * contacts only. Nothing is read until the user asks, and nothing is saved
 * before they confirmed the preview. There is no background sync. Tokens are
 * encrypted, decrypted only here, and deleted on disconnecting; the people
 * already imported stay.
 */

export const ADDRESS_BOOKS: { id: ContactsOAuthId; name: string }[] = [
  { id: "google-contacts", name: "Google Contacts" },
  { id: "outlook-contacts", name: "Outlook contacts" },
];
export const isAddressBook = (value: string): value is ContactsOAuthId => ADDRESS_BOOKS.some((book) => book.id === value);

const EXPIRY_MARGIN_MS = 2 * 60_000;
/** As many as one import takes. */
export const READ_LIMIT = 2000;

export interface AddressBookView {
  id: ContactsOAuthId;
  name: string;
  /** The server has an app registration to connect with. */
  available: boolean;
  status: "none" | "connected" | "needs-reconnect";
  emailAddress: string | null;
  lastImportAt: string | null;
}

export async function listAddressBooks(userId: string): Promise<AddressBookView[]> {
  const rows = await prisma.contactConnection.findMany({ where: { userId }, select: { provider: true, status: true, emailAddress: true, lastImportAt: true } });
  return ADDRESS_BOOKS.map((book) => {
    const row = rows.find((item) => item.provider === book.id);
    return { ...book, available: oauthConfigured(book.id), status: row ? (row.status === "connected" ? "connected" : "needs-reconnect") : "none", emailAddress: row?.emailAddress ?? null, lastImportAt: row?.lastImportAt?.toISOString() ?? null };
  });
}

const tokenColumns = (tokens: TokenSet) => ({
  accessTokenCipher: encryptSecret(tokens.accessToken),
  ...(tokens.refreshToken ? { refreshTokenCipher: encryptSecret(tokens.refreshToken) } : {}),
  tokenExpiresAt: tokens.expiresAt,
  ...(tokens.scopes.length ? { grantedScopes: tokens.scopes.join(" ") } : {}),
});

export type AddressBookFailure = "expired" | "permissions" | "failed";

export async function completeAddressBook(userId: string, provider: ContactsOAuthId, params: { state: string; code: string }): Promise<{ ok: true } | { ok: false; reason: AddressBookFailure }> {
  const pending = await consumeState(userId, provider, params.state);
  if (!pending) return { ok: false, reason: "expired" };
  const refused = async (reason: AddressBookFailure) => {
    await writeAudit({ userId, action: "contacts.connect", outcome: reason === "failed" ? "error" : "denied", metadata: { provider, reason } });
    return { ok: false as const, reason };
  };
  try {
    const tokens = await exchangeCode(provider, params.code, pending.codeVerifier);
    if (missingScopes(provider, tokens.scopes).length > 0) return await refused("permissions");
    const data = { ...(await fetchProfile(provider, tokens.accessToken)), ...tokenColumns(tokens), status: "connected" };
    const row = await prisma.contactConnection.upsert({ where: { userId_provider: { userId, provider } }, create: { userId, provider, ...data }, update: data });
    await writeAudit({ userId, action: "contacts.connect", targetType: "contactConnection", targetId: row.id, metadata: { provider } });
    return { ok: true };
  } catch (error) {
    console.error("[contacts-oauth] connection failed", error instanceof ProviderError ? error.message : "internal");
    return refused("failed");
  }
}

export async function disconnectAddressBook(userId: string, provider: ContactsOAuthId): Promise<void> {
  const row = await prisma.contactConnection.findUnique({ where: { userId_provider: { userId, provider } } });
  if (!row) return;
  const token = row.refreshTokenCipher ? decryptSecret(row.refreshTokenCipher) : null;
  // Google withdraws everything the app was given for that account, mail and calendar included.
  const same = { externalAccountId: row.externalAccountId };
  const [mailboxes, calendars, others] = await Promise.all([
    prisma.connectedAccount.count({ where: { ...same, provider: "gmail" } }),
    prisma.calendarAccount.count({ where: { ...same, status: { not: "disconnected" } } }),
    prisma.contactConnection.count({ where: { ...same, provider, id: { not: row.id } } }),
  ]);
  const shared = mailboxes + calendars + others;
  if (token && shared === 0) await revokeGrant(provider, token);
  await prisma.contactConnection.deleteMany({ where: { id: row.id } });
  await writeAudit({ userId, action: "contacts.disconnect", targetType: "contactConnection", targetId: row.id, metadata: { provider, revoked: Boolean(token) && shared === 0 } });
}

/** `rejected`: the token the provider just refused, when that is why we are asking. */
async function accessToken(id: string, provider: ContactsOAuthId, rejected: string | null): Promise<string> {
  const usable = (row: ContactConnection) => {
    const token = row.accessTokenCipher ? decryptSecret(row.accessTokenCipher) : null;
    return token && token !== rejected && (row.tokenExpiresAt?.getTime() ?? 0) - Date.now() > EXPIRY_MARGIN_MS ? token : null;
  };
  try {
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"contacts-token:" + id}))`;
        const row = await tx.contactConnection.findUnique({ where: { id } });
        if (!row || row.status !== "connected") throw new ProviderError("auth", "The address book is not connected");
        const current = usable(row);
        if (current) return current;
        const refreshToken = row.refreshTokenCipher ? decryptSecret(row.refreshTokenCipher) : null;
        if (!refreshToken) throw new ProviderError("auth", "No usable refresh token");
        const tokens = await refreshTokens(provider, refreshToken);
        await tx.contactConnection.update({ where: { id }, data: tokenColumns(tokens) });
        return tokens.accessToken;
      },
      { timeout: 30_000, maxWait: 15_000 },
    );
  } catch (error) {
    if (error instanceof ProviderError && error.code === "auth") {
      await prisma.contactConnection.updateMany({ where: { id }, data: { status: "needs-reconnect", accessTokenCipher: null, tokenExpiresAt: null } });
    }
    throw error;
  }
}

async function getJson(url: string, token: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(20_000), redirect: "error" }).catch((cause: unknown) => {
    throw new ProviderError("unavailable", "The address book did not answer", { cause });
  });
  if (response.status === 401) throw new ProviderError("auth", "Token rejected");
  if (response.status === 403) throw new ProviderError("forbidden", "Contacts permission missing or API disabled");
  if (response.status === 429) throw new ProviderError("rate-limited", "Too many requests");
  if (!response.ok) throw new ProviderError(response.status >= 500 ? "unavailable" : "rejected", `Address book error ${response.status}`);
  return (await response.json()) as Record<string, unknown>;
}

interface GooglePerson {
  names?: { displayName?: string }[];
  emailAddresses?: { value?: string; metadata?: { primary?: boolean } }[];
  phoneNumbers?: { value?: string }[];
  organizations?: { name?: string; title?: string; current?: boolean }[];
  addresses?: { city?: string; country?: string }[];
  urls?: { value?: string }[];
}
export function fromGoogle(person: GooglePerson): CardPerson {
  const work = person.organizations?.find((item) => item.current) ?? person.organizations?.[0];
  return {
    name: person.names?.[0]?.displayName ?? "",
    emails: [...(person.emailAddresses ?? [])].sort((a, b) => Number(b.metadata?.primary ?? false) - Number(a.metadata?.primary ?? false)).flatMap((item) => item.value ?? []),
    title: work?.title ?? "",
    organization: work?.name ?? "",
    phone: person.phoneNumbers?.[0]?.value ?? "",
    location: [person.addresses?.[0]?.city, person.addresses?.[0]?.country].filter(Boolean).join(", "),
    website: person.urls?.[0]?.value ?? "",
    tags: [],
  };
}

interface GraphContact {
  displayName?: string;
  emailAddresses?: { address?: string }[];
  businessPhones?: string[];
  mobilePhone?: string | null;
  companyName?: string | null;
  jobTitle?: string | null;
  businessAddress?: { city?: string; countryOrRegion?: string };
  businessHomePage?: string | null;
  categories?: string[];
}
export function fromGraph(person: GraphContact): CardPerson {
  return {
    name: person.displayName ?? "",
    emails: (person.emailAddresses ?? []).flatMap((item) => item.address ?? []),
    title: person.jobTitle ?? "",
    organization: person.companyName ?? "",
    phone: person.businessPhones?.[0] ?? person.mobilePhone ?? "",
    location: [person.businessAddress?.city, person.businessAddress?.countryOrRegion].filter(Boolean).join(", "),
    website: person.businessHomePage ?? "",
    tags: person.categories ?? [],
  };
}

async function readAll(provider: ContactsOAuthId, token: string): Promise<{ people: CardPerson[]; more: boolean }> {
  const people: CardPerson[] = [];
  if (provider === "google-contacts") {
    let page: string | null = null;
    do {
      const query = new URLSearchParams({ personFields: "names,emailAddresses,phoneNumbers,organizations,addresses,urls", pageSize: "1000", sortOrder: "FIRST_NAME_ASCENDING", ...(page ? { pageToken: page } : {}) });
      const body = (await getJson(`https://people.googleapis.com/v1/people/me/connections?${query}`, token)) as { connections?: GooglePerson[]; nextPageToken?: string };
      people.push(...(body.connections ?? []).map(fromGoogle));
      page = body.nextPageToken ?? null;
    } while (page && people.length < READ_LIMIT);
    return { people: people.slice(0, READ_LIMIT), more: page !== null || people.length > READ_LIMIT };
  }
  let next: string | null = "https://graph.microsoft.com/v1.0/me/contacts?$select=displayName,emailAddresses,businessPhones,mobilePhone,companyName,jobTitle,businessAddress,businessHomePage,categories&$orderby=displayName&$top=500";
  do {
    const body = (await getJson(next, token)) as { value?: GraphContact[]; "@odata.nextLink"?: string };
    people.push(...(body.value ?? []).map(fromGraph));
    const link: string | undefined = body["@odata.nextLink"];
    // The token goes nowhere but to Graph.
    next = link && new URL(link).origin === "https://graph.microsoft.com" ? link : null;
  } while (next && people.length < READ_LIMIT);
  return { people: people.slice(0, READ_LIMIT), more: next !== null || people.length > READ_LIMIT };
}

/** Reads the address book for the preview. Nothing is stored here. */
export async function readAddressBook(userId: string, provider: ContactsOAuthId): Promise<Result<{ people: CardPerson[]; more: boolean }>> {
  const row = await prisma.contactConnection.findUnique({ where: { userId_provider: { userId, provider } }, select: { id: true } });
  if (!row) return fail("not-found", "Connect the address book first.");
  try {
    const token = await accessToken(row.id, provider, null);
    const read = await readAll(provider, token).catch(async (error) => {
      if (!(error instanceof ProviderError) || error.code !== "auth") throw error;
      return readAll(provider, await accessToken(row.id, provider, token));
    });
    await writeAudit({ userId, action: "contacts.read", targetType: "contactConnection", targetId: row.id, metadata: { provider, count: read.people.length } });
    return { ok: true, ...read };
  } catch (error) {
    const code = error instanceof ProviderError ? error.code : "internal";
    console.error("[contacts] reading failed", code);
    if (code === "auth") return fail("conflict", "MeetingOS no longer has access to this address book. Connect it again.");
    if (code === "forbidden") return fail("forbidden", "The provider refused access to your contacts. Connect again and allow it. If that doesn't help, your administrator has to turn on the contacts API.");
    return fail("conflict", "The address book isn't answering right now. Try again in a few minutes.");
  }
}

export const markImported = (userId: string, provider: ContactsOAuthId) => prisma.contactConnection.updateMany({ where: { userId, provider }, data: { lastImportAt: new Date() } });
