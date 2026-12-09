import { withSession } from "./account-api";
import { api } from "./api";
import type { Attachment, AvatarTone, Conversation, GroupInfo, Message, Profile, Receipt } from "./models";
import type { CallEvent, CallSignal } from "./call-api";

export interface WirePerson {
  id: string;
  name: string;
  username: string;
  bio: string;
  online: boolean;
  last_seen: string | null;
  avatar_url: string | null;
  saved: boolean;
}

export interface WireMessage {
  id: string;
  client_id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  attachment: Attachment | null;
  sent_at: string;
  status: "sent" | Receipt;
  starred: boolean;
  sender_name?: string | null;
  system?: boolean;
  reactions?: Record<string, string>;
}

export interface WireChat {
  id: string;
  peer: WirePerson | null;
  group: GroupInfo | null;
  latest: WireMessage | null;
  unread_count: number;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  favorite: boolean;
}

const tones: AvatarTone[] = ["violet", "rose", "amber", "mint", "blue", "slate"];

export function displayPerson({ last_seen, avatar_url, ...person }: WirePerson): Profile {
  return { ...person, lastSeen: last_seen ?? undefined, avatarUrl: avatar_url ?? undefined, tone: tones[person.id.charCodeAt(0) % tones.length] };
}

export function displayMessage(message: WireMessage): Message {
  const { client_id, conversation_id, sender_id, sent_at, attachment, sender_name, ...fields } = message;
  return { ...fields, clientId: client_id, conversationId: conversation_id, senderId: sender_id,
    sentAt: sent_at, attachment: attachment ?? undefined, senderName: sender_name ?? undefined };
}

export function messagePreview(message: Message) {
  return message.content || (message.attachment?.kind === "image" ? "Photo"
    : message.attachment?.kind === "video" ? "Video" : message.attachment?.name ?? "Message");
}

export function attachmentUrl(conversationId: string, assetId: string, download = false) {
  return (api.defaults.baseURL ?? "").replace(/\/$/, "") + `/api/conversations/${conversationId}/attachments/${assetId}`
    + (download ? "?download=true" : "");
}

export function displayChat(chat: WireChat): Conversation {
  const { peer, group, latest, unread_count, ...fields } = chat;
  return { ...fields, peer: peer ? displayPerson(peer) : undefined, group: group ?? undefined,
    latest: latest ? displayMessage(latest) : undefined, unreadCount: unread_count };
}

export type ChatPreferences = Partial<Pick<Conversation, "archived" | "favorite" | "pinned" | "muted">> & { unread?: boolean };
export type SendEvent = { type: "message.send"; conversation_id: string; client_id: string; content: string };
export type ClientEvent = SendEvent
  | CallSignal
  | { type: "monitor.ping"; request_id: string }
  | { type: "typing"; conversation_id: string; active: boolean }
  | { type: "receipt"; conversation_id: string; message_id: string; status: Receipt };
export type ServerEvent =
  | CallEvent
  | { type: "monitor.pong"; request_id: string }
  | { type: "ready" }
  | { type: "refresh"; conversation_id?: string }
  | { type: "message"; message: WireMessage }
  | { type: "error"; client_id?: string; detail: string }
  | { type: "typing"; conversation_id: string; user_id: string; active: boolean }
  | { type: "receipt"; conversation_id: string; message_id: string; user_id: string; status: Receipt; group?: boolean }
  | { type: "reaction"; conversation_id: string; message_id: string; user_id: string; emoji: string | null }
  | { type: "presence"; user_id: string; online: boolean; last_seen: string | null };

export const chatApi = {
  async directory(query: string, signal?: AbortSignal) {
    return withSession(async () => (await api.get<WirePerson[]>("/api/contacts", { params: { query }, signal })).data.map(displayPerson));
  },
  async saveContact(id: string, saved: boolean) {
    await withSession(() => saved ? api.put(`/api/contacts/${id}`) : api.delete(`/api/contacts/${id}`));
  },
  async conversations() {
    return withSession(async () => (await api.get<WireChat[]>("/api/conversations")).data.map(displayChat));
  },
  async open(id: string) {
    return withSession(async () => displayChat((await api.post<WireChat>("/api/conversations", { contact_id: id })).data));
  },
  async history(id: string, before?: string) {
    return withSession(async () => {
      const { data } = await api.get<{ messages: WireMessage[]; next_cursor: string | null }>(
        `/api/conversations/${id}/messages`, { params: { before } },
      );
      return { messages: data.messages.map(displayMessage), cursor: data.next_cursor };
    });
  },
  async send(event: SendEvent) {
    return withSession(async () => {
      const { client_id, content } = event;
      const response = await api.post<WireMessage>(`/api/conversations/${event.conversation_id}/messages`, { client_id, content });
      return displayMessage(response.data);
    });
  },
  async uploadAttachment(chatId: string, file: File, clientId: string, content: string, progress: (percent: number) => void) {
    return withSession(async () => {
      const data = new FormData();
      data.set("file", file);
      data.set("client_id", clientId);
      data.set("content", content);
      const response = await api.post<WireMessage>(`/api/conversations/${chatId}/attachments`, data, {
        timeout: 100_000,
        onUploadProgress: event => { if (event.progress !== undefined) progress(Math.round(event.progress * 100)); },
      });
      return displayMessage(response.data);
    });
  },
  async downloadAttachment(chatId: string, assetId: string) {
    return withSession(async () => (await api.get<Blob>(attachmentUrl(chatId, assetId, true), {
      responseType: "blob", timeout: 90_000,
    })).data);
  },
  async previewAttachment(chatId: string, assetId: string, signal: AbortSignal) {
    return withSession(async () => (await api.get<Blob>(attachmentUrl(chatId, assetId), {
      responseType: "blob", timeout: 90_000, signal,
    })).data);
  },
  async preferences(id: string, changes: ChatPreferences) {
    await withSession(() => api.patch(`/api/conversations/${id}`, changes));
  },
  async star(message: Message, starred: boolean) {
    await withSession(() => api.patch(`/api/conversations/${message.conversationId}/messages/${message.id}`, { starred }));
  },
  async react(message: Message, emoji: string | null) {
    await withSession(() => api.put(`/api/conversations/${message.conversationId}/messages/${message.id}/reaction`, { emoji }));
  },
  async starred() {
    return withSession(async () => (await api.get<WireMessage[]>("/api/messages/starred")).data.map(displayMessage));
  },
};
