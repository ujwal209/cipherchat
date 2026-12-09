import { ArrowLeft, Check, CheckCheck, Clock3, Phone, RotateCcw, Search, Star, Video, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { AppLoader } from "@/components/ui/app-loader";
import { ConversationInfo } from "./conversation-info";
import { ConversationMenu } from "./conversation-menu";
import { ChatComposer } from "./chat-composer";
import { MessageAttachment } from "./message-attachment";
import { useWorkspace } from "@/lib/workspace-store";
import { chatTitle, type Conversation, type Message } from "@/lib/models";
import { cn, formatDay, formatTime } from "@/lib/utils";
import { GroupProfile } from "./group-management";
import { ReactionCounts, ReactionPicker } from "./message-reactions";
import { useCalls } from "./call-provider";

function MessageBubble({ message, own, viewer, onStar, onRetry, onReact }: {
  message: Message; own: boolean; viewer: string; onStar: () => void; onRetry: () => void; onReact: (emoji: string) => void;
}) {
  if (message.system) return <div className="system-message">{message.content}</div>;
  const receipt = message.status;
  return (
    <div className={cn("message-row", own && "message-own")}>
      <div className={cn("message-bubble", message.attachment && "message-with-attachment")}>
        {!own && message.senderName && <div className="message-sender">{message.senderName}</div>}
        {message.attachment && <MessageAttachment chatId={message.conversationId} file={message.attachment} />}
        {message.content && <p>{message.content}</p>}
        <span className="message-meta">
          {message.starred && <Star size={11} fill="currentColor" aria-label="Starred" />}
          <time dateTime={message.sentAt}>{formatTime(message.sentAt)}</time>
          {own && receipt === "sending" && <Clock3 size={14} aria-label="Sending" />}
          {own && receipt === "sent" && <Check size={15} aria-label="Sent" />}
          {own && (receipt === "delivered" || receipt === "read") &&
            <CheckCheck size={15} className={receipt === "read" ? "receipt-read" : undefined}
              aria-label={receipt === "read" ? "Read" : "Delivered"} />}
        </span>
        <ReactionCounts message={message} viewer={viewer} select={onReact} />
      </div>
      {receipt === "failed" ? <Button variant="ghost" size="small" className="message-retry"
        aria-label="Retry sending message" title={message.error} onClick={onRetry}><RotateCcw size={14} />Retry</Button>
        : receipt !== "sending" && <div className="message-actions">
          <ReactionPicker select={onReact} />
          <Button variant="ghost" size="icon" className="message-control" aria-label={message.starred ? "Unstar message" : "Star message"}
            aria-pressed={message.starred} onClick={onStar} title={message.starred ? "Unstar message" : "Star message"}><Star size={15} /></Button>
        </div>}
    </div>
  );
}

export function ChatThread({ chat, mobileOpen, onBack }: { chat: Conversation; mobileOpen: boolean; onBack: () => void }) {
  const { viewerId, drafts, setDraft, toggleStar, react, send, retry, loadHistory, signalTyping, acknowledge, connection } = useWorkspace();
  const calls = useCalls();
  const thread = useWorkspace(state => state.threads[chat.id]);
  const typing = useWorkspace(state => state.typing[chat.id]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const typeTimer = useRef(0);
  const lastTyping = useRef(0);
  const query = search.trim().toLowerCase();
  const history = thread?.messages ?? [];
  const shown = query ? history.filter(message => message.content.toLowerCase().includes(query)
    || message.attachment?.name.toLowerCase().includes(query)) : history;
  const latestId = history.at(-1)?.id;
  const latestIncoming = history.findLast(message => message.senderId !== viewerId && !message.system);
  const contact = chat.peer;
  const group = chat.group;
  const title = chatTitle(chat);
  const restricted = group?.admins_only && group.owner_id !== viewerId && !group.admins.includes(viewerId);
  const draft = drafts[chat.id] ?? "";

  useEffect(() => {
    if (!query && atBottom.current) bottom.current?.scrollIntoView({ block: "end" });
  }, [latestId, mobileOpen, query]);

  useEffect(() => {
    if (!latestIncoming || query || connection !== "connected") return;
    const checkVisibility = () => {
      acknowledge(latestIncoming, "delivered");
      if (atBottom.current && !document.hidden) acknowledge(latestIncoming, "read");
    };
    checkVisibility();
    document.addEventListener("visibilitychange", checkVisibility);
    return () => document.removeEventListener("visibilitychange", checkVisibility);
  }, [latestIncoming, acknowledge, query, connection]);

  useEffect(() => () => {
    window.clearTimeout(typeTimer.current);
    if (lastTyping.current) signalTyping(chat.id, false);
  }, [chat.id, signalTyping]);

  function stopTyping() {
    if (lastTyping.current) signalTyping(chat.id, false);
    lastTyping.current = 0;
    window.clearTimeout(typeTimer.current);
  }

  function write(value: string) {
    setDraft(chat.id, value);
    if (!value.trim()) {
      stopTyping();
      return;
    }
    const now = Date.now();
    if (now - lastTyping.current >= 1800) {
      signalTyping(chat.id, true);
      lastTyping.current = now;
    }
    window.clearTimeout(typeTimer.current);
    typeTimer.current = window.setTimeout(stopTyping, 1800);
  }

  function prepareSend() {
    atBottom.current = true;
    stopTyping();
  }

  async function earlier() {
    const viewport = scroll.current;
    const height = viewport?.scrollHeight ?? 0;
    const position = viewport?.scrollTop ?? 0;
    await loadHistory(chat.id, true);
    requestAnimationFrame(() => {
      if (viewport) viewport.scrollTop = position + viewport.scrollHeight - height;
    });
  }

  return (
    <section className="chat-thread" aria-label={`Conversation with ${title}`}>
      <header className="thread-header">
        <Button variant="ghost" size="icon" className="mobile-back" aria-label="Back to list" onClick={onBack}><ArrowLeft size={21} /></Button>
        {contact && <ConversationInfo contact={contact} avatar />}
        {group && <GroupProfile chat={chat} trigger={<button className="clickable-avatar" type="button" aria-label="Group info">
          <Avatar name={title} tone="mint" src={group.avatar_url} group />
        </button>} />}
        <div className="thread-contact">
          <h2>{title}</h2>
          <p className={cn(contact?.online && "thread-online")}>
            {typing ? "Typing…" : group ? `${group.member_count} members` : contact?.online ? "Online" : contact?.lastSeen
              ? `Last seen ${formatDay(contact.lastSeen).toLowerCase()} at ${formatTime(contact.lastSeen)}` : "Offline"}
          </p>
        </div>
        <div className="thread-actions">
          {contact?.username && <>
            <Button variant="ghost" size="icon" aria-label="Voice call" title="Voice call" disabled={connection !== "connected" || calls?.busy}
              onClick={() => void calls?.start(chat.id, "voice")}><Phone size={18} /></Button>
            <Button variant="ghost" size="icon" aria-label="Video call" title="Video call" disabled={connection !== "connected" || calls?.busy}
              onClick={() => void calls?.start(chat.id, "video")}><Video size={19} /></Button>
          </>}
          <Button variant="ghost" size="icon" aria-label="Search messages" aria-expanded={searchOpen} title="Search messages"
            onClick={() => { setSearchOpen(value => !value); setSearch(""); }}><Search size={20} /></Button>
          <ConversationMenu chat={chat} />
        </div>
      </header>
      {searchOpen && <div className="thread-search"><div className="search-field">
        <Search size={17} /><input autoFocus value={search} onChange={event => setSearch(event.target.value)}
          onKeyDown={event => { if (event.key === "Escape") { setSearchOpen(false); setSearch(""); } }}
          placeholder="Search this chat" aria-label="Search this chat" />
        <Button variant="ghost" size="icon" aria-label="Close message search"
          onClick={() => { setSearchOpen(false); setSearch(""); }}><X size={17} /></Button>
      </div></div>}
      <div className="thread-scroll" ref={scroll} onScroll={event => {
        const view = event.currentTarget;
        atBottom.current = view.scrollHeight - view.scrollTop - view.clientHeight < 65;
        if (atBottom.current && latestIncoming && !document.hidden && !query) acknowledge(latestIncoming, "read");
      }}>
        <div className="thread-content">
          {thread?.cursor && !query && <div className="history-controls">
            <Button size="small" variant="outline" disabled={thread.loading} onClick={() => void earlier()}>Load earlier messages</Button>
          </div>}
          {thread?.error && <div className="thread-empty" role="alert">{thread.error}
            <Button size="small" variant="outline" onClick={() => void loadHistory(chat.id)}>Try again</Button>
          </div>}
          {!shown.length && !thread?.error && (thread?.loading ? <AppLoader label="Loading messages" />
            : <div className="thread-empty">{query ? "No matches in loaded messages." : "No messages yet. Start the conversation below."}</div>)}
          <div className="thread-messages" role="log" aria-label="Message history" aria-live={query ? "off" : "polite"}>
            {shown.map((message, index) => {
              const day = new Date(message.sentAt).toDateString();
              const previous = shown[index - 1];
              const newDay = day !== (previous && new Date(previous.sentAt).toDateString());
              const own = message.senderId === viewerId;
              return <div key={message.id} className={cn("message-entry", !newDay && previous?.senderId === message.senderId && "message-continuation")}>
                {newDay && <div className="date-divider"><span>{formatDay(message.sentAt)}</span></div>}
                <MessageBubble message={message} own={own} viewer={viewerId} onRetry={() => retry(message)}
                  onReact={emoji => void react(message, message.reactions?.[viewerId] === emoji ? null : emoji)}
                  onStar={() => void toggleStar(message).catch(() => undefined)} />
              </div>;
            })}
            <div ref={bottom} />
          </div>
        </div>
      </div>
      {restricted ? <footer className="thread-footer restricted-composer">Only admins can send messages in this group.</footer>
        : <ChatComposer chatId={chat.id} draft={draft} change={write} beforeSend={prepareSend} sendText={() => send(chat.id)} />}
    </section>
  );
}
