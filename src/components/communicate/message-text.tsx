"use client";

import * as React from "react";
import { PersonTrigger } from "@/components/people/person-popover";
import { isJustEmoji, parseMessage, type Inline } from "@/lib/communicate/format";
import { cn } from "@/lib/utils";

/** Draws the parsed text as elements. Nothing a person typed becomes markup. */
export const MessageText = React.memo(function MessageText({ body, mentions, me, className, still = false }: { body: string; mentions: { id: string; name: string }[]; me: string | null; className?: string; /** Inside a link: names are only text. */ still?: boolean }) {
  const blocks = React.useMemo(() => parseMessage(body), [body]);
  const draw = (nodes: Inline[]): React.ReactNode =>
    nodes.map((node, index) => {
      switch (node.t) {
        case "text": return node.v;
        case "bold": return <strong key={index} className="font-semibold">{draw(node.c)}</strong>;
        case "italic": return <em key={index}>{draw(node.c)}</em>;
        case "strike": return <s key={index}>{draw(node.c)}</s>;
        case "code": return <code key={index} className="rounded-[5px] bg-surface-strong px-1 py-0.5 font-mono text-[0.92em]">{node.v}</code>;
        case "link": return <a key={index} href={node.href} target="_blank" rel="noopener noreferrer nofollow" className="text-brand-700 underline decoration-brand-700/40 underline-offset-2 hover:decoration-current">{node.v}</a>;
        case "mention": {
          const person = mentions.find((item) => item.id === node.id);
          const text = <Mention key={index} mine={node.id === me}>@{person?.name ?? "former member"}</Mention>;
          return person && !still ? <PersonTrigger key={index} person={`u_${person.id}`} name={person.name} className="inline rounded-[5px] underline-offset-2 hover:underline">{text}</PersonTrigger> : text;
        }
        case "everyone": return <Mention key={index} mine>@everyone</Mention>;
      }
    });
  if (isJustEmoji(body)) return <p className={cn("text-[32px] leading-10", className)}>{body.trim()}</p>;
  return (
    <div className={cn("space-y-1.5 whitespace-pre-wrap break-words [overflow-wrap:anywhere]", className)}>
      {blocks.map((block, index) => {
        switch (block.t) {
          case "p": return <p key={index}>{draw(block.c)}</p>;
          case "quote": return <blockquote key={index} className="border-l-2 border-border-strong pl-3 text-muted-foreground">{draw(block.c)}</blockquote>;
          case "pre": return <pre key={index} tabIndex={0} className="overflow-x-auto whitespace-pre rounded-lg border bg-surface px-3 py-2 font-mono text-[13px] leading-5">{block.v}</pre>;
          case "list": {
            const List = block.ordered ? "ol" : "ul";
            return <List key={index} className={cn("space-y-0.5 pl-5", block.ordered ? "list-decimal" : "list-disc")}>{block.items.map((item, at) => <li key={at}>{draw(item)}</li>)}</List>;
          }
        }
      })}
    </div>
  );
});

const Mention = ({ mine, children }: { mine: boolean; children: React.ReactNode }) => (
  <span className={cn("rounded-[5px] px-1 font-medium", mine ? "bg-warning-100 text-foreground" : "bg-brand-50 text-brand-700")}>{children}</span>
);
