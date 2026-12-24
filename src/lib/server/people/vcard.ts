/** vCard files (2.1, 3.0 and 4.0), as phones and address books write them. */

export interface CardPerson {
  name: string;
  emails: string[];
  title: string;
  organization: string;
  phone: string;
  location: string;
  website: string;
  tags: string[];
}

export const isVCard = (text: string) => /^\uFEFF?\s*BEGIN:VCARD/i.test(text);

const unescape = (value: string) => value.replace(/\\([nN,;:\\])/g, (_, char: string) => (char === "n" || char === "N" ? "\n" : char)).trim();
/** Splits at separators that are not escaped. */
const split = (value: string, separator: ";" | ",") => value.split(separator === ";" ? /(?<!\\);/ : /(?<!\\),/).map(unescape);

function quotedPrintable(value: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const hex = value[i] === "=" ? /^[0-9A-Fa-f]{2}/.exec(value.slice(i + 1, i + 3)) : null;
    if (hex) {
      bytes.push(Number.parseInt(hex[0], 16));
      i += 2;
    } else bytes.push(...new TextEncoder().encode(value[i]!));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

export function parseVCards(text: string): CardPerson[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    // Long lines continue after a space, or after "=" in quoted-printable values.
    .replace(/\n[ \t]/g, "")
    .replace(/^([^:\n]*QUOTED-PRINTABLE[^:\n]*:(?:.*=\n)+.*)$/gim, (line) => line.replace(/=\n/g, ""))
    .split("\n");
  const people: CardPerson[] = [];
  let card: (CardPerson & { parts: string }) | null = null;
  for (const line of lines) {
    const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    if (colon < 0) continue;
    const [head, ...parameters] = line.slice(0, colon).split(";");
    const key = head!.replace(/^.*\./, "").trim().toUpperCase();
    const raw = line.slice(colon + 1);
    const value = parameters.some((item) => /QUOTED-PRINTABLE/i.test(item)) ? quotedPrintable(raw) : raw;
    if (key === "BEGIN" && /^vcard$/i.test(value.trim())) card = { name: "", emails: [], title: "", organization: "", phone: "", location: "", website: "", tags: [], parts: "" };
    if (!card) continue;
    switch (key) {
      case "FN":
        card.name ||= unescape(value);
        break;
      case "N": {
        const [last, first, middle] = split(value, ";");
        card.parts = [first, middle, last].filter(Boolean).join(" ");
        break;
      }
      case "EMAIL":
        if (value.trim()) card.emails.push(unescape(value).replace(/^mailto:/i, ""));
        break;
      case "TEL":
        card.phone ||= unescape(value).replace(/^tel:/i, "");
        break;
      case "ORG":
        card.organization ||= split(value, ";")[0]!;
        break;
      case "TITLE":
        card.title ||= unescape(value);
        break;
      case "ADR": {
        // Box, extra, street, city, region, code, country.
        const address = split(value, ";");
        card.location ||= [address[3], address[6]].filter(Boolean).join(", ");
        break;
      }
      case "URL":
        card.website ||= unescape(value);
        break;
      case "CATEGORIES":
        card.tags.push(...split(value, ",").filter(Boolean));
        break;
      case "END": {
        const { parts, ...person } = card;
        people.push({ ...person, name: person.name || parts });
        card = null;
      }
    }
  }
  return people;
}

const escape = (value: string) => value.replace(/[\\,;]/g, "\\$&").replace(/\r?\n/g, "\\n");
/** Lines longer than 75 bytes are folded, never inside a character. */
function fold(line: string): string {
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char);
    if (size + bytes > 74) {
      out.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += bytes;
  }
  return [...out, current].join("\r\n ");
}

export function writeVCards(people: CardPerson[]): string {
  return people
    .map((person) => {
      const words = person.name.trim().split(/\s+/);
      const last = words.length > 1 ? words.pop()! : "";
      return [
        "BEGIN:VCARD",
        "VERSION:3.0",
        `FN:${escape(person.name)}`,
        `N:${escape(last)};${escape(words.join(" "))};;;`,
        ...person.emails.map((email, index) => `EMAIL;TYPE=INTERNET${index === 0 ? ",PREF" : ""}:${escape(email)}`),
        ...(person.title ? [`TITLE:${escape(person.title)}`] : []),
        ...(person.organization ? [`ORG:${escape(person.organization)}`] : []),
        ...(person.phone ? [`TEL:${escape(person.phone)}`] : []),
        ...(person.location ? [`ADR:;;;${escape(person.location)};;;`] : []),
        ...(person.website ? [`URL:${escape(person.website)}`] : []),
        ...(person.tags.length ? [`CATEGORIES:${person.tags.map(escape).join(",")}`] : []),
        "END:VCARD",
      ].map(fold).join("\r\n");
    })
    .join("\r\n") + (people.length ? "\r\n" : "");
}
