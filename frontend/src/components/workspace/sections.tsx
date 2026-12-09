import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRight, MessageCircle, Moon, Search, Star, Sun, UserRoundMinus,
  UserRoundPlus, X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useAccount } from "@/components/auth/account-provider";
import { Brand } from "@/components/brand";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { AppLoader } from "@/components/ui/app-loader";
import { accountApi } from "@/lib/account-api";
import { describeApiError } from "@/lib/api";
import { chatApi, messagePreview } from "@/lib/chat-api";
import { chatTitle, sectionNames, type Message, type Profile, type WorkspaceSection } from "@/lib/models";
import { formatDay } from "@/lib/utils";
import { usePeopleSearch } from "@/lib/use-people-search";
import { useWorkspace } from "@/lib/workspace-store";
import { AccountProfile } from "./account-profile";
import { ConversationInfo } from "./conversation-info";
import { GroupsPanel } from "./group-management";
import { StoriesPanel } from "./stories-panel";
import { CallsPanel } from "./calls-panel";
import { NetworkPanel } from "./network-panel";

type Section = Exclude<WorkspaceSection, "chats" | "archived">;

function Contacts() {
  const navigate = useNavigate();
  const startChat = useWorkspace(state => state.startChat);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const needle = query.trim();
  const directory = usePeopleSearch(query);

  async function open(person: Profile) {
    setBusy(person.id);
    setError("");
    try {
      await startChat(person);
      await navigate({ to: "/chats" });
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      setBusy(null);
    }
  }

  async function save(person: Profile) {
    setBusy(person.id);
    setError("");
    try {
      await chatApi.saveContact(person.id, !person.saved);
      directory.refresh();
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      setBusy(null);
    }
  }

  function renderPerson(person: Profile) {
    return <div className="section-row" key={person.id}>
      <ConversationInfo contact={person} avatar />
      <div className="section-row-text"><strong>{person.name}</strong><span>@{person.username}</span></div>
      <Button variant="ghost" size="icon" disabled={busy !== null} onClick={() => void save(person)}
        aria-label={person.saved ? `Remove ${person.name} from contacts` : `Save ${person.name} to contacts`}
        title={person.saved ? "Remove contact" : "Save contact"}>
        {person.saved ? <UserRoundMinus size={18} /> : <UserRoundPlus size={18} />}
      </Button>
      <Button variant="outline" size="small" disabled={busy !== null} onClick={() => void open(person)}>
        <MessageCircle size={16} /> Chat<span className="sr-only"> with {person.name}</span>
      </Button>
    </div>;
  }

  const sections = needle ? [{ name: "Search results", people: directory.people }] : [
    { name: "Saved contacts", people: directory.people.filter(person => person.saved) },
    { name: "Suggested people", people: directory.people.filter(person => !person.saved) },
  ];

  return <>
    <div className="search-field section-search"><Search size={17} />
      <input value={query} onChange={event => { setQuery(event.target.value); setError(""); }}
        placeholder="Name, username or full email" aria-label="Find people by name, username or full email" />
      {query && <Button variant="ghost" size="icon" aria-label="Clear search" onClick={() => setQuery("")}><X size={16} /></Button>}
    </div>
    {(error || directory.error) && <div className="section-error" role="alert"><span>{error || directory.error}</span>
      <Button variant="outline" size="small" onClick={() => { setError(""); directory.refresh(); }}>Try again</Button>
    </div>}
    <div className="directory-results" aria-busy={directory.loading}>
      {directory.loading && <AppLoader label={needle ? "Searching people" : "Loading contacts"} />}
      {!directory.loading && !directory.error && sections.filter(section => section.people.length).map(section => (
        <section className="directory-group" key={section.name}>
          <h2>{section.name}</h2>
          <div className="section-list">{section.people.map(renderPerson)}</div>
        </section>
      ))}
      {!directory.loading && !directory.error && !directory.people.length && <p className="list-empty" role="status">
        {needle.includes("@") && !needle.startsWith("@") ? "No match. Enter the full email address."
          : needle ? "No matching accounts." : "No other discoverable accounts yet."}
      </p>}
    </div>
  </>;
}

function Starred() {
  const navigate = useNavigate();
  const { conversations, select, toggleStar } = useWorkspace();
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void chatApi.starred().then(
      data => { if (active) setMessages(data); },
      failure => { if (active) setError(describeApiError(failure)); },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  return <div className="section-list">
    {loading && <AppLoader label="Loading starred messages" />}
    {error && <div className="list-empty" role="alert"><p>{error}</p><Button size="small" variant="outline"
      onClick={() => { setLoading(true); setError(""); setRevision(value => value + 1); }}>Try again</Button></div>}
    {messages.map(message => {
      const chat = conversations.find(item => item.id === message.conversationId);
      return <div key={message.id} className="section-row">
        {chat && <Avatar name={chatTitle(chat)} tone={chat.peer?.tone ?? "mint"} src={chat.peer?.avatarUrl ?? chat.group?.avatar_url} group={!!chat.group} />}
        <div className="section-row-text"><strong>{messagePreview(message)}</strong><span>{chat ? chatTitle(chat) : "Conversation"} · {formatDay(message.sentAt)}</span></div>
        {chat && <Button variant="outline" size="small" onClick={() => {
          select(chat.id);
          void navigate({ to: chat.archived ? "/archived" : "/chats" });
        }}>Open chat<ArrowUpRight size={15} /></Button>}
        <Button variant="ghost" size="icon" aria-label="Unstar message" title="Unstar message" onClick={() => {
          void toggleStar(message).then(() => setMessages(rows => rows.filter(row => row.id !== message.id)), () => undefined);
        }}><Star size={17} fill="currentColor" /></Button>
      </div>;
    })}
    {!loading && !error && !messages.length && <div className="feature-empty"><Star size={26} />
      <h2>No starred messages</h2><p>Star a message in a chat to save it here.</p>
    </div>}
  </div>;
}

function Settings() {
  const { theme, setTheme } = useWorkspace();
  const account = useAccount();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setSigningOut(true);
    setError("");
    try {
      await accountApi.logout();
      account.setProfile(null);
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      setSigningOut(false);
    }
  }
  return <>
    <section className="settings-card">
      <h2>Appearance</h2><p>Choose the theme for this browser.</p>
      <div className="theme-options" role="group" aria-label="Color theme">
        <Button variant={theme === "light" ? "primary" : "outline"} aria-pressed={theme === "light"} onClick={() => setTheme("light")}><Sun size={18} />Light</Button>
        <Button variant={theme === "dark" ? "primary" : "outline"} aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}><Moon size={18} />Dark</Button>
      </div>
    </section>
    <section className="settings-card">
      <h2>Account</h2><p>{account.profile?.email}</p>
      <div className="theme-options">
        <Button variant="outline" onClick={signOut} disabled={signingOut}>Sign out</Button>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
    </section>
  </>;
}

export function SectionPanel({ section, groupInvite }: { section: Section; groupInvite?: string }) {
  const account = useAccount();
  return (
    <main className="section-panel">
      <header className="section-header"><span className="workspace-wordmark"><Brand /></span></header>
      <div className="section-body">
        <div className="section-title"><h1>{sectionNames[section]}</h1></div>
        {section === "contacts" && <Contacts />}
        {section === "starred" && <Starred />}
        {section === "profile" && account.profile && <AccountProfile key={account.profile.id} profile={account.profile} />}
        {section === "settings" && <Settings />}
        {section === "network" && <NetworkPanel />}
        {section === "groups" && <GroupsPanel invite={groupInvite} />}
        {section === "stories" && <StoriesPanel />}
        {section === "calls" && <CallsPanel />}
      </div>
    </main>
  );
}
