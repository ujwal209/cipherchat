import { Info, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { usePhotoViewer } from "@/components/media/photo-viewer";
import type { Profile } from "@/lib/models";
import { formatDay, formatTime } from "@/lib/utils";

export function ConversationInfo({ contact, avatar = false }: { contact: Profile; avatar?: boolean }) {
  const view = usePhotoViewer();
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        {avatar ? <button type="button" className="clickable-avatar" aria-label={`View ${contact.name}'s profile`} title="View profile">
          <Avatar name={contact.name} tone={contact.tone} src={contact.avatarUrl} online={contact.online} />
        </button> : <Button variant="ghost" size="icon" aria-label="Conversation information" title="Conversation information"><Info size={20} /></Button>}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content info-dialog">
          <div className="dialog-heading">
            <Dialog.Title>Contact info</Dialog.Title>
            <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close"><X size={20} /></Button></Dialog.Close>
          </div>
          <div className="profile-preview">
            {contact.avatarUrl ? <button className="clickable-avatar" type="button" aria-label={`Open ${contact.name}’s photo`}
              onClick={() => view([{ id: contact.id, name: `${contact.name}’s photo`, thumbnail: contact.avatarUrl! }])}>
              <Avatar name={contact.name} tone={contact.tone} size="large" src={contact.avatarUrl} online={contact.online} />
            </button> : <Avatar name={contact.name} tone={contact.tone} size="large" online={contact.online} />}
            <h2>{contact.name}</h2>
            {contact.username && <p>@{contact.username}</p>}
            <p>{contact.online ? "Online" : contact.lastSeen
              ? `Last seen ${formatDay(contact.lastSeen).toLowerCase()} at ${formatTime(contact.lastSeen)}` : "Offline"}</p>
          </div>
          <Dialog.Description className="info-description">
            {contact.bio || "No bio yet."}
          </Dialog.Description>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
