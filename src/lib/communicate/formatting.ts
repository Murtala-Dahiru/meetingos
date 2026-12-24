/** What the formatting buttons do to the text: pure, so the text field only has to put the answer in. */

export interface Edit {
  /** Replaces the text from here … */
  from: number;
  /** … to here … */
  to: number;
  /** … with this, and selects this part of the result. */
  insert: string;
  select: [number, number];
}

export type InlineMark = "bold" | "italic" | "strike" | "code";
export type LineMark = "quote" | "bullets" | "numbers";
const SIGN: Record<InlineMark, string> = { bold: "**", italic: "_", strike: "~~", code: "`" };

/** Puts the marks around the selection, or takes them away again. */
export function mark(text: string, from: number, to: number, kind: InlineMark): Edit {
  const sign = SIGN[kind];
  // Marks must touch the words, so spaces at the ends stay outside.
  while (from < to && /\s/.test(text[from]!)) from += 1;
  while (to > from && /\s/.test(text[to - 1]!)) to -= 1;
  const inside = text.slice(from, to);
  const size = sign.length;
  if (text.slice(from - size, from) === sign && text.slice(to, to + size) === sign) return { from: from - size, to: to + size, insert: inside, select: [from - size, to - size] };
  if (inside.length > size * 2 && inside.startsWith(sign) && inside.endsWith(sign)) return { from, to, insert: inside.slice(size, -size), select: [from, to - size * 2] };
  return { from, to, insert: sign + inside + sign, select: [from + size, to + size] };
}

const LINE: Record<LineMark, RegExp> = { quote: /^> ?/, bullets: /^[-*•] /, numbers: /^\d{1,3}[.)] / };

/** Whole lines: quote, list, numbered list. Again takes it away. */
export function markLines(text: string, from: number, to: number, kind: LineMark): Edit {
  const start = text.lastIndexOf("\n", from - 1) + 1;
  const next = text.indexOf("\n", to);
  const end = next === -1 ? text.length : next;
  const lines = text.slice(start, end).split("\n");
  const on = lines.every((line) => LINE[kind].test(line));
  const plain = lines.map((line) => line.replace(LINE.quote, "").replace(LINE.bullets, "").replace(LINE.numbers, ""));
  const insert = (on ? plain : plain.map((line, index) => (kind === "quote" ? "> " : kind === "bullets" ? "- " : `${index + 1}. `) + line)).join("\n");
  return { from: start, to: end, insert, select: from === to && lines.length === 1 ? [start + insert.length, start + insert.length] : [start, start + insert.length] };
}

export function codeBlock(text: string, from: number, to: number): Edit {
  const before = from > 0 && text[from - 1] !== "\n" ? "\n" : "";
  const after = to < text.length && text[to] !== "\n" ? "\n" : "";
  const insert = `${before}\`\`\`\n${text.slice(from, to)}\n\`\`\`${after}`;
  const at = from + before.length + 4;
  return { from, to, insert, select: [at, at + (to - from)] };
}

/** A new line in a list begins the next item; on an empty item it ends the list. */
export function newLine(text: string, at: number): Edit | null {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const line = text.slice(start, at);
  const item = /^(\s{0,3})(?:([-*•])|(\d{1,3})([.)])|(>))( ?)(.*)$/.exec(line);
  if (!item || (!item[6] && !item[5])) return null;
  const [, indent, bullet, number, dot, quote, , rest] = item;
  if (!rest!.trim()) return { from: start, to: at, insert: "", select: [start, start] };
  const next = `\n${indent}${bullet ? `${bullet} ` : quote ? "> " : `${Number(number) + 1}${dot} `}`;
  return { from: at, to: at, insert: next, select: [at + next.length, at + next.length] };
}
