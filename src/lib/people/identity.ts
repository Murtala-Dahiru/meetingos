/**
 * Who somebody is, as the browser sees it. One shape for everybody: a person
 * with an account, a contact of one's own, a contact a colleague shares, or
 * an address nobody knows yet.
 *
 * `ref` names a person in links and requests: `@username` for an account, a
 * contact's id for one's own contact, `s_<id>` for a shared one. Requests may
 * also use `u_<account id>`, which lists of colleagues have at hand, or an
 * email address.
 */

export const AUDIENCES = ["public", "organization", "connections", "private"] as const;
export type Audience = (typeof AUDIENCES)[number];

export const AUDIENCE_LABEL: Record<Audience, string> = {
  public: "Anyone who can open my profile",
  organization: "Colleagues and connections",
  connections: "Connections only",
  private: "Only me",
};

/** How the viewer knows an account, closest first. Nobody else can open it. */
export const RELATIONS = ["self", "colleague", "connection", "conversation", "met", "found"] as const;
export type Relation = (typeof RELATIONS)[number];

/** Whether something set for `audience` is shown to somebody related like this. */
export function mayRead(audience: Audience, relation: Relation): boolean {
  if (relation === "self") return true;
  if (audience === "public") return true;
  if (audience === "organization") return relation === "colleague" || relation === "connection";
  return audience === "connections" && relation === "connection";
}

/* ─── Usernames ─────────────────────────────────────────────────────────── */

const RESERVED = new Set(["admin", "administrator", "meetingos", "support", "help", "system", "security", "root", "me", "you", "everyone", "here", "channel", "all", "new", "null", "undefined"]);

export const cleanHandle = (raw: string): string => raw.trim().replace(/^@/, "").toLowerCase();

/** What is wrong with a username, or null. */
export function handleProblem(raw: string): string | null {
  const handle = cleanHandle(raw);
  if (handle.length < 3 || handle.length > 30) return "Use 3 to 30 characters.";
  if (!/^[a-z0-9][a-z0-9._-]*[a-z0-9]$/.test(handle)) return "Use letters, numbers, dots, hyphens and underscores. Start and end with a letter or number.";
  return RESERVED.has(handle) ? "This username can't be used." : null;
}

/** A first username from a name. Never from the email address: that would give it away. */
export function handleFrom(name: string): string {
  const base = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.+/, "").slice(0, 24).replace(/\.+$/, "");
  const handle = base.length < 3 ? `person${base ? `.${base}` : ""}` : base;
  return RESERVED.has(handle) ? `${handle}.1` : handle;
}

/* ─── Refs ──────────────────────────────────────────────────────────────── */

export type PersonRef =
  | { kind: "account"; userId: string }
  | { kind: "handle"; handle: string }
  | { kind: "contact"; contactId: string }
  | { kind: "shared"; contactId: string }
  | { kind: "email"; email: string };

export function parseRef(raw: string): PersonRef | null {
  let ref = raw.trim();
  if (ref.startsWith("%40")) ref = `@${ref.slice(3)}`;
  if (!ref || ref.length > 330) return null;
  if (ref.startsWith("@")) return handleProblem(ref) && !/^@[a-z0-9._-]{3,30}$/.test(ref) ? null : { kind: "handle", handle: cleanHandle(ref) };
  if (ref.includes("@")) return { kind: "email", email: ref.toLowerCase() };
  if (!/^[A-Za-z0-9_-]+$/.test(ref)) return null;
  if (ref.startsWith("u_")) return { kind: "account", userId: ref.slice(2) };
  if (ref.startsWith("s_")) return { kind: "shared", contactId: ref.slice(2) };
  return { kind: "contact", contactId: ref };
}

/** The person a link inside the app leads to, if it leads to one. */
export const personOfHref = (href: string): string | null => /^\/people\/((?:c|cm)[a-z0-9]{20,}|@[a-z0-9._-]+)(?=$|[?#])/.exec(href)?.[1] ?? null;

export const personHref = (ref: string) => `/people/${ref.startsWith("@") ? ref : encodeURIComponent(ref)}`;

/* ─── The card ──────────────────────────────────────────────────────────── */

export interface SharedOrg {
  id: string;
  name: string;
  /** What they do there. */
  title: string | null;
  teams: string[];
}

export interface PersonActions {
  /** Direct chat inside this organization. */
  chat: { organizationId: string } | null;
  /** Address for mail and calendar invitations, when the viewer may know it. */
  email: string | null;
  /** Start a meeting now and let them know. */
  meet: boolean;
  schedule: boolean;
  addContact: boolean;
  removeContact: boolean;
  /** Invite them to become a connection. */
  connect: boolean;
  /** Organizations the viewer may invite them to. */
  inviteTo: { id: string; name: string }[];
  /** There is a full profile to open. */
  open: boolean;
}

export interface PersonCard {
  ref: string;
  kind: "account" | "contact" | "shared" | "unknown";
  name: string;
  /** What they like to be called, when that is not the name. */
  preferredName: string | null;
  /** Without the @. */
  handle: string | null;
  /** The account's address was confirmed when it was made. Contacts never have this. */
  verified: boolean;
  isSelf: boolean;
  relation: Relation | null;
  /** For presence and calls. Only of people whose presence the viewer may see. */
  userId: string | null;
  photo: string | null;
  avatarToken: string;
  title: string | null;
  organization: string | null;
  headline: string | null;
  bio: string | null;
  location: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  sharedOrgs: SharedOrg[];
  /** The viewer's own contact for this person. */
  contact: { id: string; name: string; starred: boolean; archived: boolean } | null;
  /** Colleagues who share this contact, when the card comes from them. */
  sharedBy: { name: string; organization: string }[];
  /** An invitation of the viewer's that is still open. */
  invited: boolean;
  can: PersonActions;
}

/** What the popover adds a moment later: records only. */
export interface PersonContext {
  last: { kind: "email" | "chat" | "meeting"; title: string; at: string; href: string } | null;
  next: { title: string; startUtc: string; href: string } | null;
  openCommitments: number;
}
