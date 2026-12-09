import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { describeApiError } from "./api";
import { chatApi, displayMessage, type ChatPreferences, type SendEvent, type ServerEvent } from "./chat-api";
import { connectChat, type ConnectionStatus } from "./chat-socket";
import type { Conversation, Message, Profile, Receipt } from "./models";
import type { CallSignal } from "./call-api";
import type { SocketLog } from "./network-api";

type Thread = { messages: Message[]; cursor: string | null; loading: boolean; error: string };
const blankThread: Thread = { messages: [], cursor: null, loading: false, error: "" };

interface WorkspaceState {
  viewerId: string;
  ready: boolean;
  error: string;
  notice: string;
  connection: ConnectionStatus;
  socketTrace: SocketLog[];
  theme: "light" | "dark";
  conversations: Conversation[];
  threads: Record<string, Thread>;
  selectedId: string;
  mobileThread: boolean;
  drafts: Record<string, string>;
  typing: Record<string, boolean>;
  mount: (viewerId: string, signedOut: () => void) => () => void;
  refresh: () => Promise<void>;
  setTheme: (theme: WorkspaceState["theme"]) => void;
  select: (id: string) => void;
  closeThread: () => void;
  startChat: (contact: Profile) => Promise<void>;
  openConversation: (chat: Conversation) => void;
  updateConversation: (id: string, changes: ChatPreferences) => Promise<void>;
  toggleStar: (message: Message) => Promise<void>;
  react: (message: Message, emoji: string | null) => Promise<void>;
  loadHistory: (id: string, older?: boolean) => Promise<void>;
  setDraft: (id: string, content: string) => void;
  send: (id: string) => void;
  sendAttachment: (id: string, file: File, clientId: string, caption: string, progress: (percent: number) => void) => Promise<void>;
  retry: (message: Message) => void;
  signalTyping: (id: string, active: boolean) => void;
  signalCall: (event: CallSignal) => boolean;
  sampleLatency: () => Promise<number>;
  acknowledge: (message: Message, status: Receipt) => void;
  dismissNotice: () => void;
}

let channel: ReturnType<typeof connectChat> | undefined;
let epoch = 0;
let listRequest = 0;
let traceId = 0;
const typingTimers = new Map<string, number>();
const receipts = new Map<string, string>();
const statusOrder = { sending: 0, failed: 0, sent: 1, delivered: 2, read: 3 };

function mergeMessages(previous: Message[], next: Message[], preserveStars = false) {
  const messages = new Map(previous.map(message => [`${message.senderId}:${message.clientId}`, message]));
  for (const message of next) {
    const key = `${message.senderId}:${message.clientId}`;
    const existing = messages.get(key);
    const status = existing && statusOrder[existing.status] > statusOrder[message.status] ? existing.status : message.status;
    messages.set(key, { ...message, status, starred: preserveStars && existing ? existing.starred : message.starred });
  }
  return [...messages.values()].sort((a, b) => a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id));
}

function incomingMessage(message: Message) {
  useWorkspace.setState(state => {
    const thread = state.threads[message.conversationId] ?? blankThread;
    const chat = state.conversations.find(item => item.id === message.conversationId);
    const duplicate = thread.messages.some(row => row.senderId === message.senderId && row.clientId === message.clientId)
      || chat?.latest?.id === message.id;
    const conversations = state.conversations.map(item => {
      if (item.id !== message.conversationId || (item.latest && item.latest.id > message.id)) return item;
      const latest = item.latest?.id === message.id ? mergeMessages([item.latest], [message], true)[0] : message;
      return { ...item, latest, unreadCount: item.unreadCount + Number(!duplicate && message.senderId !== state.viewerId) };
    });
    const updateThread = state.selectedId === message.conversationId || state.threads[message.conversationId];
    return {
      conversations,
      threads: updateThread ? { ...state.threads, [message.conversationId]: {
        ...thread, messages: mergeMessages(thread.messages, [message], true),
      } } : state.threads,
    };
  });
}

function handleEvent(event: ServerEvent) {
  const state = useWorkspace.getState();
  switch (event.type) {
    case "ready":
      receipts.clear();
      void state.refresh();
      if (state.selectedId) void state.loadHistory(state.selectedId);
      break;
    case "refresh":
      void state.refresh();
      if (event.conversation_id === state.selectedId) void state.loadHistory(state.selectedId);
      break;
    case "message": {
      const message = displayMessage(event.message);
      incomingMessage(message);
      if (!state.conversations.some(chat => chat.id === message.conversationId)) void state.refresh();
      state.acknowledge(message, "delivered");
      break;
    }
    case "typing":
      window.clearTimeout(typingTimers.get(event.conversation_id));
      useWorkspace.setState(current => ({ typing: { ...current.typing, [event.conversation_id]: event.active } }));
      if (event.active) {
        typingTimers.set(event.conversation_id, window.setTimeout(() => {
          typingTimers.delete(event.conversation_id);
          useWorkspace.setState(current => ({ typing: { ...current.typing, [event.conversation_id]: false } }));
        }, 4200));
      }
      break;
    case "presence":
      useWorkspace.setState(current => ({
        conversations: current.conversations.map(chat => chat.peer?.id === event.user_id
          ? { ...chat, peer: { ...chat.peer, online: event.online, lastSeen: event.last_seen ?? chat.peer.lastSeen } } : chat),
      }));
      break;
    case "receipt": {
      const { message_id: messageId, status, group } = event;
      if (group && state.selectedId === event.conversation_id) void state.loadHistory(event.conversation_id);
      useWorkspace.setState(current => {
        const thread = current.threads[event.conversation_id];
        const mine = event.user_id === current.viewerId;
        function advance(message: Message): Message {
          return !group && !mine && message.senderId === current.viewerId && message.id.length === 24 && message.id <= messageId
            && statusOrder[message.status] < statusOrder[status] ? { ...message, status } : message;
        }
        return {
          conversations: current.conversations.map(chat => {
            if (chat.id !== event.conversation_id) return chat;
            const seenLatest = !chat.latest || chat.latest.senderId === current.viewerId || chat.latest.id <= event.message_id;
            return {
              ...chat, latest: chat.latest && advance(chat.latest),
              unreadCount: mine && event.status === "read" && seenLatest ? 0 : chat.unreadCount,
            };
          }),
          threads: thread ? { ...current.threads, [event.conversation_id]: { ...thread, messages: thread.messages.map(advance) } } : current.threads,
        };
      });
      break;
    }
    case "reaction": {
      setReaction(event.conversation_id, event.message_id, event.user_id, event.emoji);
      break;
    }
    case "call.signal":
    case "call.update":
      window.dispatchEvent(new CustomEvent("cipherchat:call", { detail: event }));
      break;
    case "error":
      if (!event.client_id) useWorkspace.setState({ notice: event.detail });
  }
}

function setReaction(chatId: string, messageId: string, userId: string, emoji: string | null) {
  function update(message: Message): Message {
    if (message.id !== messageId) return message;
    const reactions = { ...message.reactions };
    if (emoji) reactions[userId] = emoji;
    else delete reactions[userId];
    return { ...message, reactions };
  }
  useWorkspace.setState(state => {
    const thread = state.threads[chatId];
    return {
      conversations: state.conversations.map(chat => chat.id === chatId && chat.latest
        ? { ...chat, latest: update(chat.latest) } : chat),
      threads: thread ? { ...state.threads, [chatId]: { ...thread, messages: thread.messages.map(update) } } : state.threads,
    };
  });
}

async function transmit(message: Message) {
  const current = epoch;
  const event: SendEvent = {
    type: "message.send", conversation_id: message.conversationId, client_id: message.clientId, content: message.content,
  };
  function fallback() {
    if (epoch !== current) return Promise.reject(new Error("Session changed"));
    return chatApi.send(event);
  }
  try {
    const stored = await (channel ? channel.send(event, fallback) : fallback());
    if (epoch === current) incomingMessage(stored);
  } catch (failure) {
    if (epoch !== current) return;
    useWorkspace.setState(state => {
      const thread = state.threads[message.conversationId];
      if (!thread) return {};
      return { threads: { ...state.threads, [message.conversationId]: {
        ...thread, messages: thread.messages.map(row => row.clientId === message.clientId && row.status === "sending"
          ? { ...row, status: "failed", error: describeApiError(failure) } : row),
      } } };
    });
  }
}

const emptyWorkspace = {
  viewerId: "", ready: false, error: "", notice: "", connection: "disconnected" as ConnectionStatus,
  conversations: [], threads: {}, selectedId: "", mobileThread: false, drafts: {}, typing: {},
  socketTrace: [],
};

export const useWorkspace = create<WorkspaceState>()(persist((set, get) => ({
  ...emptyWorkspace, theme: "dark",
  mount: (viewerId, signedOut) => {
    epoch++;
    set({ ...emptyWorkspace, viewerId });
    channel = connectChat({
      status: connection => set({ connection }),
      event: handleEvent,
      signedOut,
      trace: event => set(state => ({ socketTrace: [{
        ...event, id: ++traceId, at: new Date().toISOString(), socket: "this tab", direction: "system" as const, bytes: null,
      }, ...state.socketTrace].slice(0, 60) })),
    });
    void get().refresh();
    return () => {
      epoch++;
      channel?.close();
      channel = undefined;
      typingTimers.forEach(timer => window.clearTimeout(timer));
      typingTimers.clear();
      receipts.clear();
      set(emptyWorkspace);
    };
  },
  refresh: async () => {
    const current = epoch;
    const request = ++listRequest;
    try {
      const conversations = await chatApi.conversations();
      if (current !== epoch || request !== listRequest) return;
      set(state => ({
        conversations: conversations.map(chat => {
          const existing = state.conversations.find(item => item.id === chat.id);
          return existing?.latest && (!chat.latest || existing.latest.id > chat.latest.id)
            ? { ...chat, latest: existing.latest, unreadCount: existing.unreadCount }
            : chat;
        }),
        selectedId: conversations.some(chat => chat.id === state.selectedId) ? state.selectedId : "",
        ready: true, error: "",
      }));
    } catch (failure) {
      if (current === epoch && request === listRequest) set({ ready: true, error: describeApiError(failure) });
    }
  },
  setTheme: theme => set({ theme }),
  select: id => {
    receipts.delete(`${id}:read`);
    set({ selectedId: id, mobileThread: true });
    void get().loadHistory(id);
    if (get().conversations.some(chat => chat.id === id && chat.unreadCount)) void get().updateConversation(id, { unread: false });
  },
  closeThread: () => set({ mobileThread: false, selectedId: "" }),
  startChat: async contact => {
    const current = epoch;
    const chat = await chatApi.open(contact.id);
    if (current !== epoch) return;
    get().openConversation(chat);
  },
  openConversation: chat => {
    set(state => ({ conversations: [chat, ...state.conversations.filter(item => item.id !== chat.id)] }));
    get().select(chat.id);
  },
  react: async (message, emoji) => {
    const current = epoch;
    const viewer = get().viewerId;
    try {
      await chatApi.react(message, emoji);
      if (current === epoch) setReaction(message.conversationId, message.id, viewer, emoji);
    } catch (failure) {
      if (current === epoch) set({ notice: describeApiError(failure) });
    }
  },
  updateConversation: async (id, changes) => {
    const current = epoch;
    try {
      await chatApi.preferences(id, changes);
      if (current !== epoch) return;
      if (changes.unread === true && get().selectedId === id) get().closeThread();
      await get().refresh();
    } catch (failure) {
      if (current === epoch) set({ notice: describeApiError(failure) });
    }
  },
  toggleStar: async message => {
    if (statusOrder[message.status] === 0) return;
    const current = epoch;
    try {
      await chatApi.star(message, !message.starred);
      if (current !== epoch) return;
      set(state => {
        const thread = state.threads[message.conversationId];
        return thread ? { threads: { ...state.threads, [message.conversationId]: {
          ...thread, messages: thread.messages.map(row => row.id === message.id ? { ...row, starred: !message.starred } : row),
        } } } : {};
      });
    } catch (failure) {
      if (current === epoch) {
        set({ notice: describeApiError(failure) });
        throw failure;
      }
    }
  },
  loadHistory: async (id, older = false) => {
    const thread = get().threads[id] ?? blankThread;
    if (thread.loading || (older && !thread.cursor)) return;
    const current = epoch;
    set(state => ({ threads: { ...state.threads, [id]: { ...thread, loading: true, error: "" } } }));
    try {
      const page = await chatApi.history(id, older ? thread.cursor ?? undefined : undefined);
      if (current !== epoch) return;
      set(state => ({ threads: { ...state.threads, [id]: {
        messages: mergeMessages(state.threads[id]?.messages ?? [], page.messages),
        cursor: older || !thread.messages.length ? page.cursor : thread.cursor, loading: false, error: "",
      } } }));
    } catch (failure) {
      if (current !== epoch) return;
      set(state => ({ threads: { ...state.threads, [id]: {
        ...state.threads[id], loading: false, error: describeApiError(failure),
      } } }));
    }
  },
  setDraft: (id, content) => set(state => ({ drafts: { ...state.drafts, [id]: content } })),
  send: id => {
    const state = get();
    const content = state.drafts[id]?.trim();
    if (!content || !state.viewerId || !state.conversations.some(chat => chat.id === id)) return;
    const clientId = crypto.randomUUID();
    const message: Message = {
      id: clientId, clientId, conversationId: id, senderId: state.viewerId,
      content, sentAt: new Date().toISOString(), status: "sending", starred: false,
    };
    set(previous => {
      const thread = previous.threads[id] ?? blankThread;
      return {
        drafts: { ...previous.drafts, [id]: "" },
        threads: { ...previous.threads, [id]: { ...thread, messages: [...thread.messages, message] } },
      };
    });
    void transmit(message);
  },
  retry: message => {
    const thread = get().threads[message.conversationId];
    if (!thread?.messages.some(row => row.id === message.id && row.status === "failed")) return;
    const retry: Message = { ...message, status: "sending", error: undefined };
    set(state => ({ threads: { ...state.threads, [message.conversationId]: {
      ...thread, messages: mergeMessages(thread.messages, [retry]),
    } } }));
    void transmit(retry);
  },
  sendAttachment: async (id, file, clientId, caption, progress) => {
    const current = epoch;
    const stored = await chatApi.uploadAttachment(id, file, clientId, caption.trim(), progress);
    if (current !== epoch) return;
    incomingMessage(stored);
    if ((get().drafts[id] ?? "") === caption) get().setDraft(id, "");
  },
  signalTyping: (id, active) => { channel?.publish({ type: "typing", conversation_id: id, active }); },
  signalCall: event => channel?.publish(event) ?? false,
  sampleLatency: () => channel?.sampleLatency() ?? Promise.reject(new Error("There is no active WebSocket.")),
  acknowledge: (message, status) => {
    if (message.system || message.senderId === get().viewerId || message.id.length !== 24) return;
    const key = `${message.conversationId}:${status}`;
    if ((receipts.get(key) ?? "") >= message.id) return;
    if (channel?.publish({ type: "receipt", conversation_id: message.conversationId, message_id: message.id, status })) {
      receipts.set(key, message.id);
      if (status === "read" && (receipts.get(`${message.conversationId}:delivered`) ?? "") < message.id) {
        receipts.set(`${message.conversationId}:delivered`, message.id);
      }
    }
  },
  dismissNotice: () => set({ notice: "" }),
}), {
  name: "cipherchat-theme-v2",
  storage: createJSONStorage(() => window.localStorage),
  skipHydration: true,
  partialize: ({ theme }) => ({ theme }),
}));
