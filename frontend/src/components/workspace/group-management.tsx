import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, Camera, ImagePlus, Plus, UsersRound, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { AppLoader } from "@/components/ui/app-loader";
import { usePhotoViewer } from "@/components/media/photo-viewer";
import { UploadStatus } from "@/components/media/upload-status";
import { describeApiError } from "@/lib/api";
import type { Conversation, Profile } from "@/lib/models";
import { PROFILE_PHOTO_TYPES } from "@/lib/media-utils";
import { groupApi, type GroupChange } from "@/lib/social-api";
import { useWorkspace } from "@/lib/workspace-store";
import { ConversationInfo } from "./conversation-info";
import { PeopleChooser } from "./people-chooser";

function GroupDialog({ title, description, trigger, open, change, children }: {
  title: string; description: string; trigger: ReactNode; open: boolean; change: (open: boolean) => void; children: ReactNode;
}) {
  return <Dialog.Root open={open} onOpenChange={change}>
    <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-content group-dialog">
        <div className="dialog-heading"><Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close"><X size={19} /></Button></Dialog.Close>
        </div>
        <Dialog.Description className="info-description">{description}</Dialog.Description>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function GroupsPanel({ invite }: { invite?: string }) {
  const navigate = useNavigate();
  const { conversations, openConversation, ready, error: loadError, refresh } = useWorkspace();
  const [input, setInput] = useState(invite ?? "");
  const [error, setError] = useState("");
  const [joining, setJoining] = useState(false);
  const groups = conversations.filter(chat => chat.group);

  useEffect(() => { if (invite) setInput(invite); }, [invite]);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = input.trim().match(/(?:^|[?&]invite=)([A-Za-z0-9_-]{43})(?:$|[&#])/)?.[1];
    if (!token) { setError("Enter a valid group invitation."); return; }
    setJoining(true);
    setError("");
    try {
      const chat = await groupApi.join(token);
      openConversation(chat);
      await navigate({ to: chat.archived ? "/archived" : "/chats" });
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      setJoining(false);
    }
  }

  return <div className="social-stack">
    <div className="social-toolbar"><Button asChild><Link to="/groups/new"><Plus size={17} /> New group</Link></Button>
      <form className="join-group" onSubmit={join}>
        <label className="search-field"><input value={input} onChange={event => setInput(event.target.value)}
          placeholder="Paste a group invite link" aria-label="Group invitation link" /></label>
        <Button variant="outline" type="submit" disabled={joining || !input.trim()}>{joining ? "Joining…" : "Join"}</Button>
      </form>
    </div>
    {(error || loadError) && <div className="section-error" role="alert">{error || loadError}
      {loadError && <Button variant="outline" size="small" onClick={() => void refresh()}>Try again</Button>}
    </div>}
    {!ready && !loadError ? <AppLoader label="Loading groups" /> : groups.length ? <div className="section-list">{groups.map(chat => {
      const group = chat.group!;
      return <div className="section-row" key={chat.id}>
        <Avatar name={group.name} tone="mint" src={group.avatar_url} group />
        <div className="section-row-text"><strong>{group.name}</strong><span>{group.topic ? `${group.topic} · ` : ""}{group.member_count} members</span></div>
        <Button variant="outline" size="small" onClick={() => {
          openConversation(chat);
          void navigate({ to: chat.archived ? "/archived" : "/chats" });
        }}>Open <ArrowUpRight size={15} /></Button>
      </div>;
    })}</div> : <div className="feature-empty"><span className="feature-icon"><UsersRound size={24} /></span>
      <h2>No groups yet</h2>
      {ready && !loadError && <p>Create a group or join one with an invitation.</p>}
    </div>}
  </div>;
}

export function GroupProfile({ chat, trigger }: { chat: Conversation; trigger: ReactNode }) {
  const view = usePhotoViewer();
  const { viewerId, refresh } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState<Awaited<ReturnType<typeof groupApi.detail>>>();
  const [edit, setEdit] = useState({ name: "", topic: "", description: "", admins_only: false });
  const [people, setPeople] = useState<Profile[]>([]);
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState(false);
  const [artProgress, setArtProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState("");
  const [confirm, setConfirm] = useState<"delete" | "leave" | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const bannerInput = useRef<HTMLInputElement>(null);
  const request = useRef(0);

  async function load() {
    const version = ++request.current;
    try {
      const result = await groupApi.detail(chat.id);
      if (version !== request.current) return;
      setDetails(result);
      setEdit({ name: result.group.name, topic: result.group.topic, description: result.group.description, admins_only: result.group.admins_only });
    } catch (failure) {
      if (version === request.current) setError(describeApiError(failure));
    }
  }

  async function run(operation: () => Promise<unknown>, exit = false) {
    setPending(true);
    setError("");
    try {
      await operation();
      if (exit) setOpen(false);
      else await load();
      await refresh();
      return true;
    } catch (failure) {
      setError(describeApiError(failure));
      return false;
    } finally {
      setPending(false);
    }
  }

  function change(input: GroupChange) {
    return run(() => groupApi.change(chat.id, input), input.action === "leave" || input.action === "delete");
  }

  async function updateArtwork(file: File, placement: "photo" | "banner") {
    setArtProgress(0);
    try {
      await run(() => groupApi.photo(chat.id, file, placement, setArtProgress));
    } finally {
      setArtProgress(null);
    }
  }

  const group = details?.group ?? chat.group!;
  const owner = group.owner_id === viewerId;
  const admin = owner || group.admins.includes(viewerId);

  return <GroupDialog title={group.name} description={group.description || `${group.member_count} members`}
    trigger={trigger} open={open} change={value => {
      setOpen(value);
      if (value) { setError(""); setInvite(""); setAdding(false); setConfirm(null); void load(); }
      else request.current++;
    }}>
    {group.banner_url ? <button type="button" className="group-profile-banner group-banner-trigger" aria-label="Open group banner"
      onClick={() => view([{ id: `${chat.id}-banner`, name: `${group.name} banner`, thumbnail: group.banner_url! }])}>
      <img src={group.banner_url} alt="" />
    </button> : <div className="group-profile-banner" />}
    <div className="group-profile-heading with-banner">
      {group.avatar_url ? <button type="button" className="clickable-avatar" aria-label="Open group photo"
        onClick={() => view([{ id: `${chat.id}-photo`, name: `${group.name} photo`, thumbnail: group.avatar_url! }])}>
        <Avatar name={group.name} tone="mint" src={group.avatar_url} group size="large" />
      </button> : <Avatar name={group.name} tone="mint" group size="large" />}
      {admin && <div className="theme-options"><Button variant="outline" size="small" disabled={pending} onClick={() => uploadInput.current?.click()}>
        <Camera size={16} />Group photo
      </Button><Button variant="outline" size="small" disabled={pending} onClick={() => bannerInput.current?.click()}>
        <ImagePlus size={16} />Banner
      </Button></div>}
      <input type="file" accept={PROFILE_PHOTO_TYPES} hidden ref={uploadInput} onChange={event => {
        const file = event.target.files?.[0];
        if (file) void updateArtwork(file, "photo");
        event.target.value = "";
      }} />
      <input type="file" accept={PROFILE_PHOTO_TYPES} hidden ref={bannerInput} onChange={event => {
        const file = event.target.files?.[0];
        if (file) void updateArtwork(file, "banner");
        event.target.value = "";
      }} />
    </div>
    {group.topic && <p className="group-topic">{group.topic}</p>}
    {artProgress !== null ? <UploadStatus progress={artProgress} label="Uploading group image" finishing="Updating group artwork" />
      : pending && <AppLoader size="inline" label="Updating group" />}
    {!details && !error && <AppLoader size="inline" label="Loading group details" />}
    {error && <p className="field-error" role="alert">{error}</p>}
    {admin && details && <details className="group-settings">
      <summary>Group settings</summary>
      <form className="group-form" onSubmit={event => { event.preventDefault(); void change({ action: "details", ...edit }); }}>
        <label className="form-field">Name<input required maxLength={70} value={edit.name}
          onChange={event => setEdit({ ...edit, name: event.target.value })} /></label>
        <label className="form-field">Topic<input maxLength={60} value={edit.topic}
          onChange={event => setEdit({ ...edit, topic: event.target.value })} /></label>
        <label className="form-field">Description<textarea rows={2} maxLength={300} value={edit.description}
          onChange={event => setEdit({ ...edit, description: event.target.value })} /></label>
        <label className="check-label"><input type="checkbox" checked={edit.admins_only}
          onChange={event => setEdit({ ...edit, admins_only: event.target.checked })} />Only admins can send messages</label>
        <Button type="submit" size="small" disabled={pending || !edit.name.trim()}>Save settings</Button>
      </form>
    </details>}
    <div className="group-members-header"><h3>Members</h3>
      {admin && <Button size="small" variant="outline" onClick={() => { setPeople([]); setAdding(value => !value); }}>
        {adding ? "Cancel" : "Add people"}
      </Button>}
    </div>
    {adding && <div className="group-form">
      <PeopleChooser selected={people} change={setPeople} excluded={details?.members.map(person => person.id)} />
      <Button size="small" disabled={pending || !people.length} onClick={async () => {
        if (await change({ action: "add", members: people.map(person => person.id) })) {
          setPeople([]);
          setAdding(false);
        }
      }}>Add selected</Button>
    </div>}
    <div className="member-choices">
      {details?.members.map(person => {
        const peerAdmin = group.admins.includes(person.id);
        const editable = admin && person.id !== viewerId && person.id !== group.owner_id;
        return <div className="member-choice" key={person.id}>
          <ConversationInfo contact={person} avatar />
          <span>{person.name}<small>{person.id === group.owner_id ? "Owner" : peerAdmin ? "Admin" : `@${person.username}`}</small></span>
          {editable && <select className="member-action" value="" aria-label={`Actions for ${person.name}`} disabled={pending}
            onChange={event => {
              const action = event.target.value as "promote" | "demote" | "transfer" | "remove";
              if (action) void change({ action, member: person.id });
            }}>
            <option value="">Manage</option>
            {owner && <option value={peerAdmin ? "demote" : "promote"}>{peerAdmin ? "Demote admin" : "Make admin"}</option>}
            {owner && <option value="transfer">Transfer ownership</option>}
            {(owner || !peerAdmin) && <option value="remove">Remove member</option>}
          </select>}
        </div>;
      })}
    </div>
    <div className="theme-options">
      {admin && <Button variant="outline" size="small" disabled={pending} onClick={() => void run(async () => {
        const token = await groupApi.invite(chat.id);
        setInvite(`${window.location.origin}/groups?invite=${token}`);
      })}>New invite link</Button>}
      <Button variant="outline" size="small" disabled={pending} onClick={() => setConfirm(owner ? "delete" : "leave")}>
        {owner ? "Delete group" : "Leave group"}
      </Button>
    </div>
    {invite && <div className="group-form">
      <label className="form-field">Invitation link<input readOnly value={invite} onFocus={event => event.target.select()} /></label>
      <Button variant="outline" size="small" onClick={() => void navigator.clipboard?.writeText(invite).catch(() => undefined)}>Copy link</Button>
    </div>}
    {confirm && <div className="group-form">
      <p>{confirm === "delete" ? "Delete this group for all members?" : "Leave this group?"}</p>
      <div className="theme-options"><Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button>
        <Button disabled={pending} onClick={() => void change({ action: confirm })}>Confirm</Button></div>
    </div>}
  </GroupDialog>;
}
