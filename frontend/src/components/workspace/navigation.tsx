import { Link } from "@tanstack/react-router";
import { Activity, Archive, CircleDashed, ContactRound, Ellipsis, MessageCircle, Phone, Settings, Star, UserRound, UsersRound } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Brand } from "@/components/brand";
import { useAccount } from "@/components/auth/account-provider";
import { Avatar } from "@/components/ui/avatar";
import { sectionNames, type WorkspaceSection } from "@/lib/models";
import { useWorkspace } from "@/lib/workspace-store";

const primary = [
  { id: "chats", icon: MessageCircle }, { id: "contacts", icon: ContactRound },
  { id: "groups", icon: UsersRound }, { id: "stories", icon: CircleDashed },
  { id: "calls", icon: Phone },
] as const;

const secondary = [
  { id: "archived", icon: Archive }, { id: "starred", icon: Star }, { id: "network", icon: Activity },
] as const;
const overflow = [...secondary, { id: "settings", icon: Settings }, { id: "profile", icon: UserRound }] as const;

export function Navigation({ section }: { section: WorkspaceSection }) {
  const account = useAccount();
  const closeThread = useWorkspace(state => state.closeThread);
  const link = ({ id, icon: Icon }: (typeof primary | typeof secondary)[number]) => (
    <Link key={id} to={`/${id}`} className="nav-item" aria-current={section === id ? "page" : undefined}
      onClick={closeThread} title={sectionNames[id]} aria-label={sectionNames[id]}><Icon size={21} strokeWidth={1.75} /></Link>
  );
  return (
    <nav className="navigation" aria-label="Workspace">
      <Link className="rail-brand" to="/chats" aria-label="CipherChat home" onClick={closeThread}><Brand iconOnly /></Link>
      <div className="nav-items">{primary.map(link)}</div>
      <div className="rail-divider" />
      <div className="nav-items">{secondary.map(link)}</div>
      <div className="nav-bottom">
        <Link to="/settings" className="nav-item" aria-current={section === "settings" ? "page" : undefined}
          title="Settings" aria-label="Settings"><Settings size={21} strokeWidth={1.75} /></Link>
        <Link to="/profile" className="nav-profile" aria-current={section === "profile" ? "page" : undefined}
          title="Profile" aria-label="Profile"><Avatar name={account.profile?.name ?? "Profile"} src={account.profile?.avatar_url} tone="mint" size="small" /></Link>
      </div>
      <div className="mobile-nav">
        {primary.map(({ id, icon: Icon }) => <Link key={id} to={`/${id}`} className="mobile-nav-item"
          aria-current={section === id ? "page" : undefined} onClick={closeThread}>
          <Icon size={20} strokeWidth={1.8} /><span>{sectionNames[id]}</span>
        </Link>)}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild><button type="button" className="mobile-nav-item" aria-label="More workspace sections"
            data-active={!primary.some(item => item.id === section) || undefined}>
            <Ellipsis size={20} /><span>More</span>
          </button></DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="dropdown-content mobile-nav-menu" side="top" align="end" sideOffset={8}>
              {overflow.map(({ id, icon: Icon }) => (
                <DropdownMenu.Item key={id} asChild>
                  <Link to={`/${id}`} className="dropdown-item" onClick={closeThread}><Icon size={16} />{sectionNames[id]}</Link>
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </nav>
  );
}
