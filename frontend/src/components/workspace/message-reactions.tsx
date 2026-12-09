import { SmilePlus } from "lucide-react";
import { Popover } from "radix-ui";
import { lazy, Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Message } from "@/lib/models";

const EmojiPicker = lazy(() => import("./emoji-picker"));
const quick = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

export function ReactionPicker({ select }: { select: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  function choose(value: string) {
    select(value);
    setOpen(false);
  }
  return <Popover.Root open={open} onOpenChange={value => { setOpen(value); if (!value) setExpanded(false); }}>
    <Popover.Trigger asChild><Button variant="ghost" size="icon" className="message-control"
      aria-label="React to message" title="React to message"><SmilePlus size={16} /></Button></Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className={expanded ? "emoji-popover" : "quick-reactions"} side="top" sideOffset={8}
        collisionPadding={8} aria-label="Message reactions">
        {expanded ? <Suspense fallback={<p className="emoji-loading">Loading emoji…</p>}><EmojiPicker select={choose} /></Suspense>
          : <>{quick.map(emoji => <button key={emoji} type="button" onClick={() => choose(emoji)} aria-label={`React ${emoji}`}>{emoji}</button>)}
            <Button variant="ghost" size="icon" aria-label="More reactions" onClick={() => setExpanded(true)}><SmilePlus size={18} /></Button></>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function ReactionCounts({ message, viewer, select }: { message: Message; viewer: string; select: (value: string) => void }) {
  const reactions = Object.values(message.reactions ?? {}).reduce<Record<string, number>>((counts, emoji) => {
    counts[emoji] = (counts[emoji] ?? 0) + 1;
    return counts;
  }, {});
  if (!Object.keys(reactions).length) return null;
  return <div className="reaction-counts" aria-label="Message reactions">
    {Object.entries(reactions).map(([emoji, count]) => <button type="button" key={emoji}
      aria-pressed={message.reactions?.[viewer] === emoji} aria-label={`${emoji}, ${count} reactions`}
      onClick={() => select(emoji)}>{emoji}{count > 1 && <span>{count}</span>}</button>)}
  </div>;
}
