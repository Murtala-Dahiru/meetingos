import { randomBytes } from "node:crypto";
import type { AdapterParticipant, AdapterSendInput } from "@/lib/inbox/providers/types";

/**
 * Builds RFC 5322 messages and parses address headers. Every header value
 * passes through `clean`, which removes line breaks: without that, a subject
 * or display name could add headers of its own (for example a hidden Bcc).
 */

function clean(value: string): string {
  return value.replace(/[\r\n\0]+/g, " ").trim();
}

const isAscii = (value: string) => /^[\x20-\x7e]*$/.test(value);

/** RFC 2047 encoding, split so that no encoded word exceeds 75 characters. */
export function encodeHeader(value: string): string {
  const text = clean(value);
  if (isAscii(text)) return text;
  const words: string[] = [];
  let chunk = "";
  for (const char of text) {
    if (Buffer.byteLength(chunk + char, "utf8") > 42) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word, "utf8").toString("base64")}?=`).join("\r\n ");
}

export function formatAddress(participant: AdapterParticipant): string {
  const email = clean(participant.email).replace(/[<>\s]/g, "");
  const name = clean(participant.name);
  if (!name || name.toLowerCase() === email.toLowerCase()) return email;
  if (!isAscii(name)) return `${encodeHeader(name)} <${email}>`;
  return `"${name.replace(/(["\\])/g, "\\$1")}" <${email}>`;
}

function wrapBase64(content: Buffer): string {
  return content.toString("base64").replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

export function buildMimeMessage(from: AdapterParticipant, input: AdapterSendInput, now = new Date()): Buffer {
  const headers = [
    `From: ${formatAddress(from)}`,
    `To: ${input.to.map(formatAddress).join(",\r\n ")}`,
    ...(input.cc.length ? [`Cc: ${input.cc.map(formatAddress).join(",\r\n ")}`] : []),
    ...(input.bcc.length ? [`Bcc: ${input.bcc.map(formatAddress).join(",\r\n ")}`] : []),
    `Subject: ${encodeHeader(input.subject)}`,
    `Date: ${now.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: ${clean(input.messageIdHeader)}`,
    ...(input.inReplyToHeader ? [`In-Reply-To: ${clean(input.inReplyToHeader)}`] : []),
    ...(input.references?.length ? [`References: ${input.references.map(clean).join("\r\n ")}`] : []),
    "MIME-Version: 1.0",
  ];
  const text = [
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(Buffer.from(input.bodyPlain.replace(/\r?\n/g, "\r\n"), "utf8")),
  ];

  if (!input.attachments?.length) return Buffer.from([...headers, ...text, ""].join("\r\n"), "utf8");

  const boundary = `mos_${randomBytes(16).toString("hex")}`;
  const parts = input.attachments.flatMap((attachment) => {
    const filename = clean(attachment.filename).replace(/["\\]/g, "_") || "attachment";
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(attachment.mimeType) ? attachment.mimeType : "application/octet-stream";
    const disposition = isAscii(filename)
      ? `attachment; filename="${filename}"`
      : `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`;
    return [
      `--${boundary}`,
      `Content-Type: ${type}`,
      `Content-Disposition: ${disposition}`,
      "Content-Transfer-Encoding: base64",
      "",
      wrapBase64(attachment.content),
    ];
  });
  return Buffer.from(
    [
      ...headers,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      ...text,
      ...parts,
      `--${boundary}--`,
      "",
    ].join("\r\n"),
    "utf8",
  );
}

/** Decodes RFC 2047 words, for providers that return raw header text. */
export function decodeHeader(value: string): string {
  return value
    .replace(/(\?=)\s+(=\?)/g, "$1$2")
    .replace(/=\?([\w-]+)\?([bq])\?([^?]*)\?=/gi, (whole, charset: string, encoding: string, data: string) => {
      try {
        const bytes =
          encoding.toLowerCase() === "b"
            ? Buffer.from(data, "base64")
            : Buffer.from(
                data
                  .replace(/_/g, " ")
                  .replace(/=([0-9a-f]{2})/gi, (_m, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))),
                "latin1",
              );
        return new TextDecoder(charset).decode(bytes);
      } catch {
        return whole;
      }
    });
}

/** Splits an address header on commas that are outside quotes and brackets. */
export function parseAddressList(header: string | undefined): AdapterParticipant[] {
  if (!header) return [];
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let depth = 0;
  for (let index = 0; index < header.length; index += 1) {
    const char = header[index]!;
    if (char === "\\" && quoted) {
      current += char + (header[index + 1] ?? "");
      index += 1;
      continue;
    }
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === "<") depth += 1;
    else if (!quoted && char === ">") depth = Math.max(0, depth - 1);
    if ((char === "," || char === ";") && !quoted && depth === 0) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);

  const participants: AdapterParticipant[] = [];
  for (const part of parts) {
    const raw = part.trim();
    if (!raw) continue;
    const bracket = raw.match(/^(.*)<([^<>]+)>\s*$/s);
    const email = (bracket ? bracket[2]! : raw).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) continue;
    const name = bracket
      ? decodeHeader(bracket[1]!.trim().replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1")).trim()
      : "";
    participants.push({ name: name || email, email });
  }
  return participants;
}
