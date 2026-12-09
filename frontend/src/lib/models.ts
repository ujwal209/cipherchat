export type AvatarTone = "violet" | "rose" | "amber" | "mint" | "blue" | "slate";

export interface Profile {
  id: string;
  name: string;
  username: string;
  bio: string;
  tone: AvatarTone;
  online: boolean;
  lastSeen?: string;
  avatarUrl?: string;
  saved: boolean;
}

export interface Conversation {
  id: string;
  peer?: Profile;
  group?: GroupInfo;
  latest?: Message;
  unreadCount: number;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  favorite: boolean;
}

export interface GroupInfo {
  name: string;
  description: string;
  topic: string;
  owner_id: string;
  admins: string[];
  admins_only: boolean;
  avatar_url?: string | null;
  banner_url?: string | null;
  member_count: number;
}

export function chatTitle(chat: Conversation) {
  return chat.group?.name ?? chat.peer?.name ?? "Conversation";
}

export type Receipt = "delivered" | "read";
export type MessageStatus = "sending" | "sent" | Receipt | "failed";

export interface Attachment {
  id: string;
  name: string;
  kind: "image" | "video" | "document";
  mime_type: string;
  size: number;
}

export interface Message {
  id: string;
  clientId: string;
  conversationId: string;
  senderId: string;
  content: string;
  attachment?: Attachment;
  senderName?: string;
  system?: boolean;
  reactions?: Record<string, string>;
  sentAt: string;
  status: MessageStatus;
  starred: boolean;
  error?: string;
}

export const sectionNames = {
  chats: "Chats",
  contacts: "Contacts",
  groups: "Groups",
  stories: "Stories",
  calls: "Calls",
  archived: "Archived chats",
  starred: "Starred messages",
  network: "Network monitor",
  profile: "Profile",
  settings: "Settings",
} as const;

export type WorkspaceSection = keyof typeof sectionNames;
