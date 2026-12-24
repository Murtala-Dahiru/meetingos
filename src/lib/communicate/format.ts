/**
 * Message text. People write a small, familiar subset of Markdown; it is
 * parsed into a tree and drawn as elements, never as HTML, so nothing a
 * person types can become markup.
 *
 * Mentions are stored by id, `<@user>` and `<!everyone>`: a renamed person
 * keeps their mentions, and a name typed by hand is just text.
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "bold" | "italic" | "strike"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; v: string }
  | { t: "mention"; id: string }
  | { t: "everyone" };

export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "quote"; c: Inline[] }
  | { t: "list"; ordered: boolean; items: Inline[][] }
  | { t: "pre"; v: string };

const MENTION = /<@([A-Za-z0-9-]{1,64})>/g;
export const EVERYONE = "<!everyone>";

export const mentionedIds = (body: string): string[] => [...new Set([...stripCode(body).matchAll(MENTION)].map((match) => match[1]!))];
export const mentionsEveryone = (body: string): boolean => stripCode(body).includes(EVERYONE);

/** Code is quoted text: a mention in it calls nobody. */
const stripCode = (body: string) => body.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/`[^`\n]+`/g, " ");

// Order matters: code first, so nothing inside it is read as formatting.
const TOKEN =
  /(`[^`\n]+`)|<@([A-Za-z0-9-]{1,64})>|(<!everyone>)|(https?:\/\/[^\s<>"'`]+)|\*\*(?=\S)([^\n]*?\S)\*\*|~~(?=\S)([^\n]*?\S)~~|(?<![\p{L}\p{N}_])_(?=\S)([^\n]*?\S)_(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\p{L}\p{N}*])/gu;

/** A link ends before the punctuation of the sentence around it. */
function trimLink(url: string): string {
  let end = url.length;
  while (end > 0) {
    const last = url[end - 1]!;
    if (/[.,;:!?*_~]/.test(last)) end -= 1;
    else if (last === ")" && (url.slice(0, end).match(/\(/g)?.length ?? 0) < (url.slice(0, end).match(/\)/g)?.length ?? 0)) end -= 1;
    else break;
  }
  return url.slice(0, end);
}

export function parseInline(source: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  const text = (value: string) => {
    if (!value) return;
    const last = out[out.length - 1];
    if (last?.t === "text") last.v += value;
    else out.push({ t: "text", v: value });
  };
  TOKEN.lastIndex = 0;
  const pattern = new RegExp(TOKEN.source, TOKEN.flags);
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    text(source.slice(at, match.index));
    at = match.index + match[0].length;
    const [, code, mention, everyone, url, bold, strike, underscored, starred] = match;
    if (code) out.push({ t: "code", v: code.slice(1, -1) });
    else if (mention) out.push({ t: "mention", id: mention });
    else if (everyone) out.push({ t: "everyone" });
    else if (url) {
      const href = trimLink(url);
      out.push({ t: "link", href, v: href });
      at = match.index + href.length;
      pattern.lastIndex = at;
    } else if (depth > 4) text(match[0]);
    else if (bold) out.push({ t: "bold", c: parseInline(bold, depth + 1) });
    else if (strike) out.push({ t: "strike", c: parseInline(strike, depth + 1) });
    else out.push({ t: "italic", c: parseInline((underscored ?? starred)!, depth + 1) });
  }
  text(source.slice(at));
  return out;
}

export function parseMessage(body: string): Block[] {
  const blocks: Block[] = [];
  const parts = body.split(/```(?:[a-z0-9+#-]*\n)?([\s\S]*?)(?:```|$)/i);
  parts.forEach((part, index) => {
    if (index % 2 === 1) {
      if (part.trim()) blocks.push({ t: "pre", v: part.replace(/\n$/, "") });
      return;
    }
    let paragraph: string[] = [];
    let quote: string[] = [];
    let list: { ordered: boolean; items: Inline[][] } | null = null;
    const flush = () => {
      if (paragraph.length) blocks.push({ t: "p", c: parseInline(paragraph.join("\n")) });
      if (quote.length) blocks.push({ t: "quote", c: parseInline(quote.join("\n")) });
      if (list) blocks.push({ t: "list", ...list });
      paragraph = [];
      quote = [];
      list = null;
    };
    const text = index === 0 ? part : part.replace(/^\n/, "");
    for (const line of text.replace(/\n$/, "").split("\n")) {
      const quoted = /^>\s?(.*)$/.exec(line);
      const item = /^\s{0,3}(?:([-*•])|(\d{1,3})[.)])\s+(.+)$/.exec(line);
      if (quoted) {
        if (!quote.length) flush();
        quote.push(quoted[1]!);
      } else if (item) {
        const ordered = item[2] !== undefined;
        const running = list as { ordered: boolean; items: Inline[][] } | null;
        if (!running || running.ordered !== ordered) {
          flush();
          list = { ordered, items: [] };
        }
        list!.items.push(parseInline(item[3]!));
      } else if (!line.trim()) {
        flush();
      } else {
        if (!paragraph.length) flush();
        paragraph.push(line);
      }
    }
    flush();
  });
  return blocks;
}

const inlineText = (nodes: Inline[], nameOf: (id: string) => string): string =>
  nodes
    .map((node) => {
      switch (node.t) {
        case "text": case "code": case "link": return node.v;
        case "mention": return `@${nameOf(node.id)}`;
        case "everyone": return "@everyone";
        default: return inlineText(node.c, nameOf);
      }
    })
    .join("");

/** One plain line for lists, quotes and notifications. */
export function plainText(body: string, nameOf: (id: string) => string = () => "someone", max = 160): string {
  const text = parseMessage(body)
    .map((block) => (block.t === "pre" ? block.v : block.t === "list" ? block.items.map((item) => inlineText(item, nameOf)).join(", ") : inlineText(block.c, nameOf)))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : text;
}

/** One to three emoji and nothing else are shown large. */
export const isJustEmoji = (body: string) =>
  /^(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*\s*){1,3}$/u.test(body.trim());

/** Turns the names picked in the composer into ids. Longer names go first: "Ann" is part of "Ann Lee". */
export function encodeMentions(text: string, picked: { id: string; name: string }[]): string {
  let out = text;
  for (const person of [...picked].sort((a, b) => b.name.length - a.name.length)) {
    const token = person.id === "everyone" ? EVERYONE : `<@${person.id}>`;
    out = out.split(`@${person.name}`).join(token);
  }
  return out;
}

export function decodeMentions(body: string, nameOf: (id: string) => string): { text: string; picked: { id: string; name: string }[] } {
  const picked = mentionedIds(body).map((id) => ({ id, name: nameOf(id) }));
  if (mentionsEveryone(body)) picked.push({ id: "everyone", name: "everyone" });
  let text = body.split(EVERYONE).join("@everyone");
  for (const person of picked) text = text.split(`<@${person.id}>`).join(`@${person.name}`);
  return { text, picked };
}

export const linksIn = (body: string): string[] => [...new Set([...stripCode(body).matchAll(/https?:\/\/[^\s<>"'`]+/g)].map((match) => trimLink(match[0])))];
