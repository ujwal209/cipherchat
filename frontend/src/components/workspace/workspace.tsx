import { Link, useNavigate } from "@tanstack/react-router";
import { MessageCircle, MessageSquarePlus } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { AppLoader } from "@/components/ui/app-loader";
import { Button } from "@/components/ui/button";
import { useAccount } from "@/components/auth/account-provider";
import type { WorkspaceSection } from "@/lib/models";
import { cn } from "@/lib/utils";
import { pendingGroupInvite } from "@/lib/social-api";
import { useWorkspace } from "@/lib/workspace-store";
import { Navigation } from "./navigation";
import { ConversationList } from "./conversation-list";
import { ChatThread } from "./chat-thread";
import { SectionPanel } from "./sections";

export function Workspace({ section, groupInvite, children }: { section: WorkspaceSection; groupInvite?: string; children?: ReactNode }) {
  const account = useAccount();
  const { conversations, mobileThread, selectedId, select, closeThread, ready, viewerId, notice, dismissNotice } = useWorkspace();
  if (!account.ready || (account.profile && account.profile.id !== viewerId)) {
    return <AppLoader size="screen" label="Opening workspace" />;
  }
  if (account.error) {
    return <main className="chat-no-selection min-h-dvh">
      <p role="alert">{account.error}</p>
      <Button onClick={account.restore}>Try again</Button>
      <Button variant="outline" asChild><Link to="/login">Go to sign in</Link></Button>
    </main>;
  }
  if (!account.profile) return <SignInRedirect groupInvite={groupInvite} />;
  if (section !== "chats" && section !== "archived") {
    return <div className="workspace section-workspace"><Navigation section={section} />
      {children ?? <SectionPanel key={section} section={section} groupInvite={groupInvite} />}
      {notice && <WorkspaceNotice text={notice} dismiss={dismissNotice} />}
    </div>;
  }
  const archived = section === "archived";
  const selected = conversations.find(chat => chat.id === selectedId && !!chat.archived === archived);
  return (
    <div className={cn("workspace", "chat-workspace", selected && mobileThread && "mobile-thread-open")}>
      <Navigation section={section} />
      <ConversationList key={section} archived={archived} selectedId={selected?.id} onOpen={select} />
      <main className="chat-main">
        {selected ? <ChatThread key={selected.id} chat={selected} mobileOpen={mobileThread} onBack={closeThread} />
          : !ready ? <AppLoader label="Loading chats" /> : <div className="chat-no-selection">
            <span className="feature-icon"><MessageCircle size={30} /></span>
            <h2>{conversations.length ? "Select a conversation" : "Start a conversation"}</h2>
            <p>{conversations.length ? "Choose a chat to view its messages." : "Find someone by username or email."}</p>
            {!archived && <Button variant="outline" asChild>
              <Link to="/contacts"><MessageSquarePlus size={17} />New chat</Link>
            </Button>}
          </div>}
      </main>
      {notice && <WorkspaceNotice text={notice} dismiss={dismissNotice} />}
    </div>
  );
}

function SignInRedirect({ groupInvite }: { groupInvite?: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    if (groupInvite && /^[A-Za-z0-9_-]{43}$/.test(groupInvite)) {
      try { sessionStorage.setItem(pendingGroupInvite, groupInvite); } catch { /* Browser storage may be unavailable. */ }
    }
    void navigate({ to: "/login", replace: true });
  }, [groupInvite, navigate]);
  return null;
}

function WorkspaceNotice({ text, dismiss }: { text: string; dismiss: () => void }) {
  return <div className="workspace-notice" role="status">
    <span>{text}</span><Button size="small" variant="ghost" onClick={dismiss}>Dismiss</Button>
  </div>;
}
