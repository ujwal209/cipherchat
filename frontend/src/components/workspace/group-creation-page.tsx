import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Camera, ImagePlus, UsersRound, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Brand } from "@/components/brand";
import { AppLoader } from "@/components/ui/app-loader";
import { UploadStatus } from "@/components/media/upload-status";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { describeApiError } from "@/lib/api";
import { fileExtension, fileSize, PROFILE_PHOTO_TYPES } from "@/lib/media-utils";
import type { Profile } from "@/lib/models";
import { groupApi } from "@/lib/social-api";
import { useWorkspace } from "@/lib/workspace-store";
import { PeopleChooser } from "./people-chooser";

const types = PROFILE_PHOTO_TYPES.split(",");
type Placement = "photo" | "banner";

function usePreview(file: File | null) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file) { setUrl(""); return; }
    const preview = URL.createObjectURL(file);
    setUrl(preview);
    return () => URL.revokeObjectURL(preview);
  }, [file]);
  return url;
}

export function GroupCreationPage() {
  const navigate = useNavigate();
  const openConversation = useWorkspace(state => state.openConversation);
  const [details, setDetails] = useState({ name: "", topic: "", description: "", admins_only: false });
  const [art, setArt] = useState<{ photo: File | null; banner: File | null }>({ photo: null, banner: null });
  const [members, setMembers] = useState<Profile[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const attempt = useRef<string | null>(null);
  const saving = useRef(false);
  const photoPreview = usePreview(art.photo);
  const bannerPreview = usePreview(art.banner);

  function clearAttempt() {
    attempt.current = null;
    setError("");
  }

  function changeArtwork(placement: Placement, file: File | null) {
    if (file && (!types.includes(fileExtension(file)) || !file.size || file.size > 5 * 1024 * 1024)) {
      setError("Choose a JPEG, PNG, or WebP image up to 5 MB.");
      return;
    }
    clearAttempt();
    setArt(current => ({ ...current, [placement]: file }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !details.name.trim() || !members.length) return;
    saving.current = true;
    attempt.current ??= crypto.randomUUID();
    setProgress(0);
    setError("");
    try {
      const group = await groupApi.create({
        ...details, name: details.name.trim(), members: members.map(person => person.id), client_id: attempt.current,
      }, art, setProgress);
      openConversation(group);
      await navigate({ to: "/chats" });
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      saving.current = false;
      setProgress(null);
    }
  }

  return <main className="section-panel group-create-page">
    <header className="section-header">
      <span className="workspace-wordmark"><Brand /></span>
      <Button variant="ghost" size="small" asChild><Link to="/groups"><ArrowLeft size={16} />Groups</Link></Button>
    </header>
    <div className="section-body group-create-body">
      <header className="experience-heading">
        <h1>Create a group</h1>
        <p>Give it a name, set who can post, and choose the people you want to add.</p>
      </header>
      <form onSubmit={submit} className="group-create-form">
        <div className="group-create-layout">
          <fieldset disabled={progress !== null} className="group-create-options">
            <section className="experience-panel" aria-labelledby="group-details-heading">
              <h2 id="group-details-heading">Group details</h2>
              <label className="form-field">Group name<input required maxLength={70} placeholder="e.g. Weekend plans"
                value={details.name} onChange={event => { clearAttempt(); setDetails({ ...details, name: event.target.value }); }} /></label>
              <label className="form-field">Topic <input maxLength={60} placeholder="A short subtitle (optional)"
                value={details.topic} onChange={event => { clearAttempt(); setDetails({ ...details, topic: event.target.value }); }} /></label>
              <label className="form-field">Description<textarea rows={3} maxLength={300} placeholder="Tell members what this group is for"
                value={details.description} onChange={event => { clearAttempt(); setDetails({ ...details, description: event.target.value }); }} /></label>
              <label className="form-field">Who can send messages?
                <select value={details.admins_only ? "admins" : "everyone"}
                  onChange={event => { clearAttempt(); setDetails({ ...details, admins_only: event.target.value === "admins" }); }}>
                  <option value="everyone">All members</option>
                  <option value="admins">Only admins</option>
                </select>
              </label>
            </section>
            <section className="experience-panel" aria-labelledby="group-members-heading">
              <div className="experience-panel-heading"><h2 id="group-members-heading">Members</h2>
                <span>{members.length} selected</span></div>
              <PeopleChooser selected={members} change={selected => { clearAttempt(); setMembers(selected); }} />
            </section>
          </fieldset>
          <fieldset disabled={progress !== null} className="experience-panel group-artwork" aria-label="Group artwork">
            <h2>Group artwork</h2>
            <div className="group-visual-preview">
              <div className="group-profile-banner">{bannerPreview && <img src={bannerPreview} alt="Group banner preview" />}</div>
              <div className="group-visual-summary">
                <Avatar name={details.name || "New group"} tone="mint" src={photoPreview} group size="large" />
                <div><strong>{details.name.trim() || "New group"}</strong>
                  <p>{details.topic.trim() || `${members.length + 1} ${members.length ? "members" : "member"}`}</p></div>
              </div>
            </div>
            <ArtworkControl placement="photo" file={art.photo} change={file => changeArtwork("photo", file)} />
            <ArtworkControl placement="banner" file={art.banner} change={file => changeArtwork("banner", file)} />
            <small>JPEG, PNG, or WebP · Up to 5 MB each</small>
          </fieldset>
        </div>
        <footer className="group-create-footer">
          <div>
            {progress !== null ? art.photo || art.banner
              ? <UploadStatus progress={progress} label="Uploading group images" finishing="Creating your group" />
              : <AppLoader size="inline" label="Creating group" />
              : <span><UsersRound size={16} />{members.length ? `${members.length + 1} people including you` : "Choose at least one member"}</span>}
            {error && <p className="field-error" role="alert">{error}</p>}
          </div>
          <Button type="submit" disabled={progress !== null || !details.name.trim() || !members.length}>
            Create group <ArrowRight size={16} />
          </Button>
        </footer>
      </form>
    </div>
  </main>;
}

function ArtworkControl({ placement, file, change }: { placement: Placement; file: File | null; change: (file: File | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const title = placement === "photo" ? "Group photo" : "Group banner";
  const Icon = placement === "photo" ? Camera : ImagePlus;
  return <div className="artwork-control">
    <span className="artwork-icon"><Icon size={18} /></span>
    <div><strong>{title}</strong><small title={file?.name}>
      {file ? `${file.name} · ${fileSize(file.size)}` : placement === "photo" ? "Square image" : "Wide image"}
    </small></div>
    <input type="file" hidden ref={input} accept={PROFILE_PHOTO_TYPES} onChange={event => {
      const selected = event.target.files?.[0];
      if (selected) change(selected);
      event.target.value = "";
    }} />
    <Button variant="outline" size="small" aria-label={`${file ? "Change" : "Upload"} ${title.toLowerCase()}`}
      onClick={() => input.current?.click()}>{file ? "Change" : "Upload"}</Button>
    {file && <Button variant="ghost" size="icon" aria-label={`Remove ${title.toLowerCase()}`} onClick={() => change(null)}><X size={16} /></Button>}
  </div>;
}
