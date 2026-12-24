"use client";

import * as React from "react";
import { ImageOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { MessageView } from "@/lib/inbox/model";

/** Message text and sanitized HTML, with quoted history folded away. */

const REMOTE_IMAGE = /(<img\s[^>]*?)src="https?:[^"]*"/gi;

/** Splits off the trailing quoted history ("On … wrote:" and "> …"). */
export function splitQuoted(text: string): { own: string; quoted: string } {
  const lines = text.split("\n");
  let start = lines.length;
  while (start > 0 && (/^\s*>/.test(lines[start - 1]!) || lines[start - 1]!.trim() === "")) start -= 1;
  if (!lines.slice(start).some((line) => /^\s*>/.test(line))) return { own: text, quoted: "" };
  if (start > 0 && /\bwrote:\s*$/.test(lines[start - 1]!)) start -= 1;
  return { own: lines.slice(0, start).join("\n").trimEnd(), quoted: lines.slice(start).join("\n").trim() };
}

export function MessageBody({ message }: { message: MessageView }) {
  return message.bodyHtmlSanitized ? (
    <HtmlBody html={message.bodyHtmlSanitized} attachments={message.attachments} />
  ) : (
    <TextBody text={message.bodyPlain} />
  );
}

function TextBody({ text }: { text: string }) {
  const [open, setOpen] = React.useState(false);
  const { own, quoted } = React.useMemo(() => splitQuoted(text), [text]);
  return (
    <div className="max-w-[70ch] text-[14px] leading-[1.65] text-foreground">
      <p className="whitespace-pre-wrap break-words">{own}</p>
      {quoted ? (
        <>
          <Button variant="secondary" size="xs" className="mt-3 h-6 px-2" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide quoted text" : "Show quoted text"}
          </Button>
          {open ? (
            <p className="mt-3 whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-muted-foreground">
              {quoted.replace(/^\s*>\s?/gm, "")}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function HtmlBody({ html, attachments }: { html: string; attachments: MessageView["attachments"] }) {
  const [showImages, setShowImages] = React.useState(false);
  const remoteImages = React.useMemo(() => html.match(REMOTE_IMAGE)?.length ?? 0, [html]);
  const content = React.useMemo(() => {
    let output = html;
    for (const { id, isInline, contentId } of attachments) {
      if (isInline && contentId) output = output.split(`src="cid:${contentId}"`).join(`src="/api/inbox/attachments/${id}?inline=1"`);
    }
    // Remote images tell the sender when a message was opened, so they wait for consent.
    return showImages ? output : output.replace(REMOTE_IMAGE, "$1");
  }, [html, attachments, showImages]);

  return (
    <div>
      {remoteImages > 0 && !showImages ? (
        <div className="mb-4 flex max-w-[70ch] flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface px-3 py-2 text-caption text-muted-foreground">
          <ImageOff className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">Images are blocked so the sender can&apos;t see that you opened this.</span>
          <Button variant="outline" size="xs" onClick={() => setShowImages(true)}>
            Show images
          </Button>
        </div>
      ) : null}
      {/* Sanitized on the server before storage (lib/server/sanitize.ts). */}
      <div
        className="max-w-[70ch] overflow-x-auto break-words text-[14px] leading-[1.65] text-foreground [&_a]:text-brand-700 [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_font]:!text-inherit [&_h1]:text-title-3 [&_h1]:font-semibold [&_h2]:text-subtitle [&_h2]:font-semibold [&_h3]:font-semibold [&_img]:h-auto [&_img]:max-w-full [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p:first-child]:mt-0 [&_p]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-surface [&_pre]:p-3 [&_td]:!bg-transparent [&_td]:p-1 [&_td]:align-top [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5"
        dangerouslySetInnerHTML={{ __html: content }}
      />
    </div>
  );
}
