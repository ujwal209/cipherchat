import { Link } from "@tanstack/react-router";
import { Archive, BellOff, CheckCheck, MessageSquarePlus, Pin, Search, X } from "lucide-react";
import { useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { AppLoader } from "@/components/ui/app-loader";
import { useWorkspace } from "@/lib/workspace-store";
import { chatTitle, type Conversation } from "@/lib/models";
import { ConversationInfo } from "./conversation-info";
import { cn, formatDay, formatTime } from "@/lib/utils";
import { usePeopleSearch } from "@/lib/use-people-search";
import { describeApiError } from "@/lib/api";
import { messagePreview } from "@/lib/chat-api";

const filters = ["All", "Unread", "Favorites"] as const;
type Filter = typeof filters[number];

function ConversationRow({ chat, active, selfId, onOpen }: {
  chat: Conversation;
  active: boolean;
  selfId: string;
  onOpen: () => void;
}) {
  const { peer, latest } = chat;
  const day = latest && formatDay(latest.sentAt);
  const own = latest?.senderId === selfId;
  return (
    <div className={cn("conversation-row", active && "conversation-active")}>
      {peer ? <ConversationInfo contact={peer} avatar /> : <Avatar name={chatTitle(chat)} tone="mint" src={chat.group?.avatar_url} group />}
      <button type="button" className="conversation-row-action" aria-current={active ? "true" : undefined} onClick={onOpen}>
      <span className="conversation-copy">
        <span className="conversation-name">{chatTitle(chat)}</span>
        <span className="conversation-preview">
          {own && latest.status === "read" && <CheckCheck size={15} className="receipt" />}
          <span>{latest ? `${own ? "You: " : ""}${messagePreview(latest)}` : "No messages yet"}</span>
        </span>
      </span>
      <span className="conversation-meta">
        {latest && <span className={cn(chat.unreadCount > 0 && "unread-time")}>{day === "Today" ? formatTime(latest.sentAt) : day}</span>}
        <span className="conversation-flags">
          {chat.muted && <BellOff size={13} aria-label="Muted" />}
          {chat.pinned && <Pin size={13} aria-label="Pinned" />}
          {chat.unreadCount > 0 && <span className="unread-count" aria-label={`${chat.unreadCount} unread`}>{chat.unreadCount}</span>}
        </span>
      </span>
      </button>
    </div>
  );
}

export function ConversationList({ archived, selectedId, onOpen }: {
  archived: boolean;
  selectedId?: string;
  onOpen: (id: string) => void;
}) {
  const { conversations, viewerId, ready, error, refresh, connection, startChat } = useWorkspace();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState("");
  const needle = query.trim().toLowerCase();
  const directory = usePeopleSearch(query, !archived && Boolean(needle));
  const list = conversations.filter(chat =>
    chat.archived === archived && (chatTitle(chat).toLowerCase().includes(needle) || chat.peer?.username.includes(needle.replace(/^@/, "")))
    && (filter !== "Unread" || chat.unreadCount > 0)
    && (filter !== "Favorites" || chat.favorite),
  ).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
    (b.latest?.sentAt ?? "").localeCompare(a.latest?.sentAt ?? ""));
  const archivedCount = conversations.filter(chat => chat.archived).length;
  const suggestions = directory.people.filter(person => !list.some(chat => chat.peer?.id === person.id)).slice(0, 6);
  const showPeople = !archived && needle && (directory.loading || directory.error || openError
    || suggestions.length > 0 || directory.people.length === 0);

  return (
    <aside className="conversation-panel" aria-label={archived ? "Archived conversations" : "Conversations"}>
      <div className="sidebar-brand">
        <Link to="/chats" className="workspace-wordmark"><Brand /></Link>
        {connection !== "connected" && <span className="connection-tag" role="status">
          {connection === "connecting" ? "Connecting…" : "Reconnecting…"}
        </span>}
      </div>
      <div className="list-controls">
        <div className="list-heading">
          <h1>{archived ? "Archived" : "Chats"}</h1>
          <Button size="icon" asChild><Link to="/contacts" aria-label="New chat" title="New chat"><MessageSquarePlus size={19} /></Link></Button>
        </div>
        <div className="search-field">
          <Search size={17} aria-hidden="true" />
          <input value={query} onChange={event => { setQuery(event.target.value); setOpenError(""); }}
            placeholder={archived ? "Search archived chats" : "Search chats or people"}
            aria-label={archived ? "Search archived chats" : "Search chats or people"} />
          {query && <Button variant="ghost" size="icon" aria-label="Clear search" onClick={() => setQuery("")}><X size={15} /></Button>}
        </div>
        {!archived && <div className="chat-filters" role="group" aria-label="Filter conversations">
          {filters.map(item => <button type="button" key={item} aria-pressed={filter === item}
            onClick={() => setFilter(item)}>{item}</button>)}
        </div>}
      </div>
      <div className="list-label"><span>{archived ? "Archived chats" : "Conversations"}</span>{ready && <span>{list.length}</span>}</div>
      <div className="conversation-scroll" aria-busy={!ready}>
        {!ready && <AppLoader label="Loading conversations" />}
        {error && <div className="list-empty" role="alert"><p>{error}</p>
          <Button variant="outline" size="small" onClick={() => void refresh()}>Try again</Button>
        </div>}
        {ready && list.map(chat => <ConversationRow key={chat.id} chat={chat}
          active={chat.id === selectedId} selfId={viewerId} onOpen={() => onOpen(chat.id)} />)}
        {ready && !error && !list.length && <p className="list-empty">
          {needle ? "No matching chats." : archived ? "No archived chats." : filter === "All" ? "No conversations yet." : "No chats in this filter."}
        </p>}
        {showPeople && <section aria-label="People results">
          <div className="list-label">People</div>
          {directory.loading && <AppLoader size="inline" label="Searching people" />}
          {(openError || directory.error) && <p className="list-empty" role="alert">{openError || directory.error}</p>}
          {!directory.loading && !directory.error && !directory.people.length && <p className="list-empty">No matching people.</p>}
          {suggestions.map(person => <button type="button" className="conversation-row person-result" key={person.id}
            disabled={opening !== null} onClick={async () => {
              setOpening(person.id);
              setOpenError("");
              try {
                await startChat(person);
                setQuery("");
                setFilter("All");
              } catch (failure) {
                setOpenError(describeApiError(failure));
              } finally {
                setOpening(null);
              }
            }}>
            <Avatar name={person.name} tone={person.tone} src={person.avatarUrl} online={person.online} />
            <span className="conversation-copy">
              <span className="conversation-name">{person.name}</span>
              <span className="conversation-preview">@{person.username}</span>
            </span>
            <MessageSquarePlus size={16} aria-hidden="true" />
          </button>)}
        </section>}
      </div>
      {!archived && <Link className="archive-link" to="/archived">
        <Archive size={18} strokeWidth={1.8} /><span>Archived chats</span>{archivedCount > 0 && <span>{archivedCount}</span>}
      </Link>}
    </aside>
  );
}
