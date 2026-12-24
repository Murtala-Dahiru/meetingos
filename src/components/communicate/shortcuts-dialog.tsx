"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { useChatPrefs } from "@/lib/communicate/chat-prefs";

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const { enterSends } = useChatPrefs();
  const groups: { name: string; keys: [string, string[]][] }[] = [
    { name: "Moving around", keys: [["Next or previous conversation", ["Alt", "↓ ↑"]], ["Next or previous unread", ["Alt", "Shift", "↓ ↑"]], ["Find in the conversation", ["Ctrl", "Shift", "F"]], ["From message to message", ["↑ ↓"]], ["This list", ["Ctrl", "/"]]] },
    { name: "Writing", keys: [["Send", enterSends ? ["Enter"] : ["Ctrl", "Enter"]], ["New line", enterSends ? ["Shift", "Enter"] : ["Enter"]], ["Edit your last message", ["↑"]], ["Bold, italic, code", ["Ctrl", "B I E"]], ["Mention somebody", ["@"]]] },
    { name: "In a call", keys: [["Mute or unmute, anywhere", ["Ctrl", "Shift", "D"]], ["Camera, anywhere", ["Ctrl", "Shift", "E"]], ["Mute, camera, people on the full screen", ["M V P"]], ["Make the call small", ["Esc"]]] },
  ];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100svh-2rem)] max-w-md overflow-y-auto">
        <DialogHeader><DialogTitle>Keyboard shortcuts</DialogTitle><DialogDescription>On a Mac, use ⌘ instead of Ctrl.</DialogDescription></DialogHeader>
        {groups.map((group) => (
          <section key={group.name}>
            <h3 className="pb-1 text-[13px] font-semibold">{group.name}</h3>
            <dl className="divide-y">
              {group.keys.map(([what, keys]) => <div key={what} className="flex min-h-9 items-center justify-between gap-4 py-1 text-[13px]"><dt className="text-muted-foreground">{what}</dt><dd className="flex shrink-0 gap-1">{keys.map((key) => <Kbd key={key}>{key}</Kbd>)}</dd></div>)}
            </dl>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  );
}
