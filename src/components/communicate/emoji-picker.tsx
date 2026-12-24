"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { QUICK_REACTIONS } from "@/lib/communicate/model";

/** The ones people use at work, with the words they'd look for. */
const EMOJI = `👍 thumbs up yes ok good|👎 thumbs down no|❤️ heart love|😂 laugh tears funny|🎉 party celebrate congrats|👀 eyes looking|✅ check done yes|🙏 thanks please pray|🔥 fire hot great|👏 clap applause bravo|💯 hundred perfect|🚀 rocket launch ship|😀 smile happy|😄 grin happy|😅 sweat relief|😉 wink|😊 blush warm|😍 love eyes|🤩 star struck wow|😎 cool sunglasses|🤔 thinking hmm|🤨 doubt eyebrow|😐 neutral|😬 awkward grimace|🙄 eye roll|😴 sleep tired|😢 cry sad|😭 sob crying|😡 angry mad|😱 shock scream|🤯 mind blown|🥳 party face birthday|🤗 hug|🤝 handshake deal agree|👋 wave hello bye|🙌 hooray hands|💪 strong muscle|👌 ok perfect|✌️ peace two|🤞 fingers crossed luck|👇 down below|👆 up above|👉 right point|✋ hand stop|🫡 salute|🤷 shrug dunno|🤦 facepalm|💡 idea light|⭐ star|✨ sparkles new|⚡ fast lightning|💥 boom|❌ no cross wrong|❗ important exclamation|❓ question|⚠️ warning careful|🚨 alert urgent|⏰ alarm clock time|⏳ waiting hourglass|📅 calendar date|📌 pin|📎 paperclip attach|📝 note write|📄 document page|📊 chart|📈 growth up chart|📉 down chart|📣 announce megaphone|📞 phone call|💬 chat talk|📧 mail email|🔗 link|🔒 lock private|🔑 key|🔍 search|🛠️ tools fix|🐛 bug|💻 laptop computer|📱 phone mobile|💰 money|💼 work briefcase|🏆 trophy win|🎯 target goal|🥇 gold first|🎂 cake birthday|☕ coffee|🍕 pizza lunch|🍻 cheers beer|🥂 toast cheers|🌍 world earth|☀️ sun|🌧️ rain|❄️ snow cold|🌴 holiday palm vacation|✈️ travel flight|🏠 home|🚗 car|🤒 sick ill|🎧 focus headphones|🙈 monkey oops|🐢 slow turtle|💙 blue heart|💚 green heart|💜 purple heart|🖤 black heart|➕ plus one|🔄 repeat again|🟢 green go|🟡 yellow|🔴 red stop|👨‍💻 developer man|👩‍💻 developer woman`
  .split("|")
  .map((entry) => ({ emoji: entry.slice(0, entry.indexOf(" ")), words: entry.slice(entry.indexOf(" ") + 1) }));

export function EmojiPicker({ onPick, onOpenChange, children, align = "end" }: { onPick: (emoji: string) => void; onOpenChange?: (open: boolean) => void; children: React.ReactElement; align?: "start" | "end" }) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const term = query.trim().toLowerCase();
  const shown = term ? EMOJI.filter((entry) => entry.words.includes(term)) : EMOJI;
  const change = (next: boolean) => {
    setOpen(next);
    setQuery("");
    onOpenChange?.(next);
  };
  const pick = (emoji: string) => {
    change(false);
    onPick(emoji);
  };
  const cell = "flex h-9 w-full items-center justify-center rounded-md text-xl transition-colors hover:bg-surface-strong focus-visible:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60";

  /** Arrow keys move through the grid. */
  function move(event: React.KeyboardEvent<HTMLDivElement>) {
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8 }[event.key];
    if (!by) return;
    const cells = [...event.currentTarget.querySelectorAll("button")];
    const next = cells[cells.indexOf(document.activeElement as HTMLButtonElement) + by];
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-[330px] max-w-[calc(100vw-1rem)] p-3" aria-label="Emoji">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && shown[0]) {
              event.preventDefault();
              pick(shown[0].emoji);
            }
          }}
          placeholder="Search emoji"
          aria-label="Search emoji"
          autoComplete="off"
        />
        <div onKeyDown={move} className="mt-2 grid max-h-56 grid-cols-8 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable] [scrollbar-width:thin]">
          {shown.map(({ emoji, words }) => (
            <button key={emoji} type="button" className={cell} aria-label={words} title={words} onClick={() => pick(emoji)}>{emoji}</button>
          ))}
        </div>
        {shown.length === 0 ? <p className="py-6 text-center text-[13px] text-muted-foreground">No emoji for “{query}”</p> : null}
      </PopoverContent>
    </Popover>
  );
}

export function QuickReactions({ onPick, mine }: { onPick: (emoji: string) => void; mine: string[] }) {
  return (
    <div role="group" aria-label="React" className="flex justify-between gap-1 px-1 pb-1">
      {QUICK_REACTIONS.map((emoji) => (
        <button key={emoji} type="button" aria-pressed={mine.includes(emoji)} aria-label={`React with ${emoji}`} onClick={() => onPick(emoji)} className="flex size-10 items-center justify-center rounded-lg text-xl hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 aria-pressed:bg-brand-50">{emoji}</button>
      ))}
    </div>
  );
}
