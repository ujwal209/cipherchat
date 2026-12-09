import { Archive, ArchiveRestore, BellOff, BellRing, Ellipsis, Flag, Pin, PinOff, Star } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Button } from "@/components/ui/button";
import type { Conversation } from "@/lib/models";
import { useWorkspace } from "@/lib/workspace-store";

export function ConversationMenu({ chat }: { chat: Conversation }) {
  const update = useWorkspace(state => state.updateConversation);
  const actions = [
    { Icon: chat.pinned ? PinOff : Pin, label: chat.pinned ? "Unpin chat" : "Pin chat", run: () => update(chat.id, { pinned: !chat.pinned }) },
    { Icon: Star, label: chat.favorite ? "Remove from favorites" : "Add to favorites", run: () => update(chat.id, { favorite: !chat.favorite }) },
    { Icon: chat.muted ? BellRing : BellOff, label: chat.muted ? "Unmute chat" : "Mute chat", run: () => update(chat.id, { muted: !chat.muted }) },
    { Icon: Flag, label: "Mark as unread", run: () => update(chat.id, { unread: true }) },
    { Icon: chat.archived ? ArchiveRestore : Archive, label: chat.archived ? "Unarchive chat" : "Archive chat",
      run: () => update(chat.id, { archived: !chat.archived }) },
  ];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label="Conversation actions" title="Conversation actions"><Ellipsis size={21} /></Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="dropdown-content" align="end" sideOffset={8}>
          {actions.map(({ Icon, label, run }) => (
            <DropdownMenu.Item key={label} className="dropdown-item" onSelect={run}><Icon size={16} />{label}</DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
