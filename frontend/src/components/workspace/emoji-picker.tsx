import Picker, { EmojiStyle, Theme } from "emoji-picker-react";
import { useWorkspace } from "@/lib/workspace-store";

export default function EmojiPicker({ select }: { select: (emoji: string) => void }) {
  const theme = useWorkspace(state => state.theme);
  return <Picker
    onEmojiClick={({ emoji }) => select(emoji)}
    emojiStyle={EmojiStyle.NATIVE}
    theme={theme === "dark" ? Theme.DARK : Theme.LIGHT}
    previewConfig={{ showPreview: false }}
    lazyLoadEmojis
    width="100%"
    height={360}
  />;
}
