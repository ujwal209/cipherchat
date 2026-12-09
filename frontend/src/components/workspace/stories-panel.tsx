import { ChevronLeft, ChevronRight, CircleDashed, Eye, Image, Pause, Play, Send, Trash2, Video, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AppLoader } from "@/components/ui/app-loader";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useAccount } from "@/components/auth/account-provider";
import { accountApi } from "@/lib/account-api";
import { describeApiError } from "@/lib/api";
import type { Profile } from "@/lib/models";
import { storyApi, type Story } from "@/lib/social-api";
import { formatDay, formatTime } from "@/lib/utils";
import { ConversationInfo } from "./conversation-info";
import { StoryEditor } from "./story-editor";

type StoryThread = { owner: Profile; stories: Story[]; latest: Story; unseen: boolean };

export function StoriesPanel() {
  const viewer = useAccount().profile;
  const [stories, setStories] = useState<Story[]>([]);
  const [ownerId, setOwnerId] = useState("");
  const [activeId, setActiveId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [published, setPublished] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    let refreshing = false;
    async function load() {
      if (refreshing) return;
      refreshing = true;
      try {
        const list = await storyApi.list();
        if (alive) { setStories(list); setError(""); }
      } catch (failure) {
        if (alive) setError(describeApiError(failure));
      } finally {
        refreshing = false;
        if (alive) setLoading(false);
      }
    }
    void load();
    const interval = window.setInterval(() => { if (!document.hidden) void load(); }, 30_000);
    return () => { alive = false; window.clearInterval(interval); };
  }, [revision]);

  const grouped = new Map<string, Story[]>();
  for (const story of stories) {
    if (new Date(story.expires_at).getTime() <= Date.now()) continue;
    const rows = grouped.get(story.owner.id) ?? [];
    rows.push(story);
    grouped.set(story.owner.id, rows);
  }
  const own = grouped.get(viewer?.id ?? "") ?? [];
  const contacts: StoryThread[] = [...grouped.entries()].flatMap(([id, rows]) => {
    const latest = rows.at(-1);
    return id !== viewer?.id && latest
      ? [{ owner: latest.owner, stories: rows, latest, unseen: rows.some(story => !story.seen) }]
      : [];
  }).sort((a, b) => b.latest.created_at.localeCompare(a.latest.created_at));
  const recent = contacts.filter(thread => thread.unseen);
  const viewed = contacts.filter(thread => !thread.unseen);
  const activeGroup = grouped.get(ownerId) ?? [];
  const index = activeGroup.findIndex(story => story.id === activeId);
  const active = activeGroup[index];
  const queue = useRef<string[]>([]);
  function open(owner: string, items: Story[]) {
    const first = items.find(story => !story.seen) ?? items[0];
    if (!first) return;
    queue.current = contacts.map(contact => contact.owner.id);
    setOwnerId(owner);
    setActiveId(first.id);
  }
  function step(offset: number) {
    const next = activeGroup[index + offset];
    if (next) {
      setActiveId(next.id);
      return;
    }
    if (ownerId !== viewer?.id) {
      const position = queue.current.indexOf(ownerId);
      const remaining = offset > 0 ? queue.current.slice(position + 1) : queue.current.slice(0, position).toReversed();
      const nextOwner = remaining.find(id => grouped.get(id)?.length);
      if (nextOwner) {
        const updates = grouped.get(nextOwner)!;
        const first = offset > 0 ? updates.find(story => !story.seen) ?? updates[0] : updates.at(-1)!;
        setOwnerId(nextOwner);
        setActiveId(first.id);
        return;
      }
    }
    if (offset > 0) setActiveId("");
  }

  function renderThread(thread: StoryThread) {
    return <button type="button" className="status-person" key={thread.owner.id}
      onClick={() => open(thread.owner.id, thread.stories)}>
      <span className={thread.unseen ? "status-ring status-ring-fresh" : "status-ring"}>
        <Avatar name={thread.owner.name} tone={thread.owner.tone} src={thread.owner.avatarUrl} />
      </span>
      <span className="status-person-copy"><strong>{thread.owner.name}</strong>
        <span>{formatDay(thread.latest.created_at)} · {formatTime(thread.latest.created_at)}</span></span>
      <span className="status-person-media" data-color={thread.latest.color} aria-hidden="true">
        {thread.latest.attachment?.kind === "image" ? <Image size={17} />
          : thread.latest.attachment?.kind === "video" ? <Video size={17} />
            : thread.latest.text.slice(0, 16)}
      </span>
      <ChevronRight size={16} className="status-person-arrow" aria-hidden="true" />
    </button>;
  }

  return <div className="status-workspace">
    <section className="experience-panel status-own" aria-labelledby="own-status-heading">
      <div className="status-own-heading">
        <span className="status-ring"><Avatar name={viewer?.name ?? "Your profile"} tone="mint" src={viewer?.avatar_url} /></span>
        <div><h2 id="own-status-heading">My status</h2>
          <p>{own.length ? `${own.length} active ${own.length === 1 ? "story" : "stories"}` : "Share an update with your contacts."}</p>
        </div>
      </div>
      <div className="status-own-actions">
        <StoryEditor onCreated={story => {
          setStories(current => [...current.filter(item => item.id !== story.id), story]);
          setPublished(true);
          setRevision(value => value + 1);
        }} />
        {!!own.length && <Button variant="outline" onClick={() => viewer && open(viewer.id, own)}>View my status</Button>}
      </div>
      {published && <p className="status-published" role="status">Story published.</p>}
    </section>

    <div className="status-feed">
      {loading ? <div className="experience-panel"><AppLoader label="Loading stories" /></div> : <>
        {error && <div className="experience-panel section-error" role="alert">{error}
          <Button variant="outline" size="small" onClick={() => { setLoading(true); setRevision(value => value + 1); }}>Try again</Button>
        </div>}
        {!error && !contacts.length && <div className="feature-empty status-empty">
          <span className="feature-icon"><CircleDashed size={25} /></span><h2>No contact stories</h2>
          <p>Updates from people who share their status with you will appear here.</p>
        </div>}
        {!!recent.length && <section className="experience-panel status-list"><h2>Recent updates</h2>{recent.map(renderThread)}</section>}
        {!!viewed.length && <section className="experience-panel status-list"><h2>Viewed updates</h2>{viewed.map(renderThread)}</section>}
      </>}
    </div>

    <Dialog.Root open={!!active} onOpenChange={value => { if (!value) setActiveId(""); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay story-overlay" />
        {active && <StoryViewer key={active.id} story={active} index={index} length={activeGroup.length}
          own={ownerId === viewer?.id} canGoBack={index > 0 || (ownerId !== viewer?.id && queue.current.indexOf(ownerId) > 0)}
          next={() => step(1)} previous={() => step(-1)}
          onSeen={() => setStories(current => current.map(story => story.id === active.id ? { ...story, seen: true } : story))}
          onRemoved={() => {
            step(1);
            setStories(current => current.filter(story => story.id !== active.id));
            setRevision(value => value + 1);
          }} />}
      </Dialog.Portal>
    </Dialog.Root>
  </div>;
}

function StoryViewer({ story, index, length, own, canGoBack, next, previous, onSeen, onRemoved }: {
  story: Story; index: number; length: number; own: boolean; canGoBack: boolean; next: () => void; previous: () => void;
  onSeen: () => void; onRemoved: () => void;
}) {
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reply, setReply] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [viewers, setViewers] = useState<Profile[]>();
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [mediaReady, setMediaReady] = useState(!story.attachment);
  const [retry, setRetry] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  const attemptedMediaRefresh = useRef(false);
  const video = useRef<HTMLVideoElement>(null);
  const replyId = useRef("");
  const complete = useRef(false);
  const isVideo = story.attachment?.kind === "video";
  const readableMs = 6500 + Math.min(5500, story.text.length * 15);
  const mediaUrl = storyApi.media(story.id) + (retry ? "?retry=1" : "");
  const onSeenRef = useRef(onSeen);
  useEffect(() => { onSeenRef.current = onSeen; }, [onSeen]);

  useEffect(() => {
    if (own || story.seen || !mediaReady) return;
    void storyApi.view(story.id).then(() => onSeenRef.current()).catch(() => undefined);
  }, [own, story.id, story.seen, mediaReady]);

  useEffect(() => {
    if (isVideo || paused || !mediaReady) return;
    const interval = window.setInterval(() => {
      if (!document.hidden) setProgress(value => Math.min(100, value + 10_000 / readableMs));
    }, 100);
    return () => window.clearInterval(interval);
  }, [isVideo, paused, mediaReady, readableMs]);

  async function recoverMedia() {
    if (!attemptedMediaRefresh.current) {
      attemptedMediaRefresh.current = true;
      try {
        await accountApi.restore();
        setRetry(true);
        return;
      } catch {
        // The unavailable state leaves navigation and dismiss controls accessible.
      }
    }
    setMediaFailed(true);
  }

  useEffect(() => {
    if (progress >= 100 && !complete.current) {
      complete.current = true;
      next();
    }
  }, [progress, next]);

  function togglePause(value: boolean) {
    setPaused(value);
    if (value) video.current?.pause();
    else void video.current?.play().catch(() => undefined);
  }

  async function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reply.trim() || pending) return;
    setPending(true);
    setError("");
    replyId.current ||= crypto.randomUUID();
    try {
      await storyApi.reply(story.id, reply.trim(), replyId.current);
      setReply("");
      replyId.current = "";
      setStatus("Reply sent to chat.");
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      setPending(false);
    }
  }

  return <Dialog.Content className="dialog-content story-viewer" onKeyDown={event => {
    if (event.target instanceof HTMLInputElement) return;
    if (event.key === "ArrowLeft" && canGoBack) previous();
    if (event.key === "ArrowRight") next();
  }}>
    <Dialog.Title className="sr-only">{story.owner.name}'s story</Dialog.Title>
    <Dialog.Description className="sr-only">Story {index + 1} of {length}</Dialog.Description>
    <div className="story-progress" aria-hidden="true">{Array.from({ length }, (_, step) => (
      <span key={step}><i style={{ width: `${step < index ? 100 : step === index ? progress : 0}%` }} /></span>
    ))}</div>
    <div className="story-head">
      <ConversationInfo contact={story.owner} avatar />
      <div><strong>{own ? "Your story" : story.owner.name}</strong><small>{new Date(story.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</small></div>
      <Button variant="ghost" size="icon" onClick={() => togglePause(!paused)} aria-label={paused ? "Resume story" : "Pause story"}>
        {paused ? <Play size={18} /> : <Pause size={18} />}
      </Button>
      <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close story"><X size={19} /></Button></Dialog.Close>
    </div>
    <div className="story-stage" data-color={story.color} data-media={!!story.attachment || undefined}>
      {isVideo && !mediaFailed ? <video src={mediaUrl} ref={video} autoPlay muted playsInline controls
        onCanPlay={() => setMediaReady(true)}
        onTimeUpdate={event => {
          const item = event.currentTarget;
          if (Number.isFinite(item.duration) && item.duration > 0) setProgress(Math.min(99, 100 * item.currentTime / item.duration));
        }} onEnded={next} onError={() => void recoverMedia()} />
        : story.attachment ? !mediaFailed && <img src={mediaUrl} alt={story.text || "Story photo"} onLoad={() => setMediaReady(true)}
          onError={() => void recoverMedia()} />
          : <p>{story.text}</p>}
      {!mediaReady && !mediaFailed && <div className="story-stage-state"><AppLoader size="inline" label="Loading story" /></div>}
      {mediaFailed && <div className="story-stage-state" role="status">Story media is unavailable.</div>}
      {story.attachment && story.text && <span className="story-caption">{story.text}</span>}
      <div className="story-arrows">
        <Button variant="ghost" size="icon" aria-label="Previous story" disabled={!canGoBack} onClick={previous}><ChevronLeft size={23} /></Button>
        <Button variant="ghost" size="icon" aria-label="Next story" onClick={next}><ChevronRight size={23} /></Button>
      </div>
    </div>
    {own ? <div className="story-actions">
      <Button variant="outline" size="small" onClick={async () => {
        togglePause(true);
        try { setViewers(await storyApi.viewers(story.id)); } catch (failure) { setError(describeApiError(failure)); }
      }}><Eye size={16} />Viewers</Button>
      <Button variant="ghost" size="small" onClick={() => { togglePause(true); setConfirm(value => !value); }}><Trash2 size={16} />Delete</Button>
      {confirm && <Button size="small" disabled={pending} onClick={async () => {
        setPending(true);
        try { await storyApi.remove(story.id); onRemoved(); } catch (failure) { setError(describeApiError(failure)); }
        finally { setPending(false); }
      }}>Confirm delete</Button>}
      {viewers && <div className="story-viewers">{viewers.length ? viewers.map(person => <div className="member-choice" key={person.id}>
        <ConversationInfo contact={person} avatar /><span>{person.name}</span>
      </div>) : <p>No views yet.</p>}</div>}
    </div> : <form className="story-reply" onSubmit={sendReply}>
      <input value={reply} onFocus={() => togglePause(true)} onChange={event => { setReply(event.target.value); replyId.current = ""; }}
        aria-label="Reply to story" placeholder="Reply privately…" maxLength={1000} />
      <Button type="submit" size="icon" aria-label="Send story reply" disabled={pending || !reply.trim()}><Send size={16} /></Button>
    </form>}
    {error && <p className="field-error" role="alert">{error}</p>}
    {status && <p className="form-feedback" role="status">{status}</p>}
  </Dialog.Content>;
}
