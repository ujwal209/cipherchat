import { Camera } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog } from "radix-ui";
import { useAccount } from "@/components/auth/account-provider";
import { Avatar } from "@/components/ui/avatar";
import { usePhotoViewer } from "@/components/media/photo-viewer";
import { UploadStatus } from "@/components/media/upload-status";
import { Button } from "@/components/ui/button";
import { accountApi, isSignedOut, type AccountProfile as Profile, type ProfileEdit } from "@/lib/account-api";
import { describeApiError } from "@/lib/api";
import { PROFILE_PHOTO_TYPES, fileExtension } from "@/lib/media-utils";

export function AccountProfile({ profile }: { profile: Profile }) {
  const account = useAccount();
  const openPhoto = usePhotoViewer();
  const [form, setForm] = useState<ProfileEdit>({
    name: profile.name, username: profile.username, bio: profile.bio, date_of_birth: profile.date_of_birth,
  });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [photoProgress, setPhotoProgress] = useState<number | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [photoSaved, setPhotoSaved] = useState(false);
  const [selectedPhoto, setSelectedPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const uploading = useRef(false);

  useEffect(() => {
    if (!selectedPhoto) { setPreview(""); return; }
    const url = URL.createObjectURL(selectedPhoto);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedPhoto]);

  function change(field: keyof ProfileEdit, value: string | null) {
    setForm(current => ({ ...current, [field]: value }));
    setMessage("");
    setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const updated = await accountApi.updateProfile(form);
      setForm({ name: updated.name, username: updated.username, bio: updated.bio, date_of_birth: updated.date_of_birth });
      account.setProfile(updated);
      setMessage("Profile saved.");
    } catch (failure) {
      if (isSignedOut(failure)) account.setProfile(null);
      else setError(describeApiError(failure));
    } finally {
      setSaving(false);
    }
  }

  async function uploadPhoto(file: File) {
    if (uploading.current) return;
    setPhotoSaved(false);
    setPhotoError("");
    if (!PROFILE_PHOTO_TYPES.split(",").includes(fileExtension(file)) || !file.size || file.size > 5 * 1024 * 1024) {
      setPhotoError("Choose a JPEG, PNG, or WebP photo up to 5 MB.");
      return;
    }
    uploading.current = true;
    setSelectedPhoto(file);
    setPhotoProgress(0);
    try {
      account.setProfile(await accountApi.uploadProfilePhoto(file, setPhotoProgress));
      setPhotoSaved(true);
    } catch (failure) {
      if (isSignedOut(failure)) account.setProfile(null);
      else setPhotoError(describeApiError(failure));
    } finally {
      uploading.current = false;
      setSelectedPhoto(null);
      setPhotoProgress(null);
    }
  }

  return <>
    <section className="settings-card">
      <div className="section-row section-profile">
        <div className="profile-photo-preview" data-uploading={photoProgress !== null || undefined}>
          {profile.avatar_url && photoProgress === null ? <button type="button" className="clickable-avatar" aria-label="View your profile photo"
            onClick={() => openPhoto([{ id: profile.id, name: `${profile.name}’s photo`, thumbnail: profile.avatar_url! }])}>
            <Avatar name={profile.name} tone="mint" size="large" src={profile.avatar_url} />
          </button> : <Avatar name={profile.name} tone="mint" size="large" src={preview || profile.avatar_url} />}
          {photoProgress !== null && <i aria-hidden="true" />}
        </div>
        <div className="section-row-text"><strong>{profile.name}</strong><span>{profile.email}</span></div>
        <input ref={fileInput} type="file" accept={PROFILE_PHOTO_TYPES} hidden onChange={event => {
          const file = event.target.files?.[0];
          if (file) void uploadPhoto(file);
          event.target.value = "";
        }} />
        <Button variant="outline" size="small" disabled={saving || photoProgress !== null} onClick={() => fileInput.current?.click()}>
          <Camera size={17} />{profile.avatar_url ? "Change photo" : "Upload photo"}
        </Button>
      </div>
      {photoProgress !== null && <UploadStatus progress={photoProgress} label="Uploading profile photo" finishing="Updating your profile" />}
      {photoError && <p className="field-error" role="alert">{photoError}</p>}
      {photoSaved && <p role="status">Profile photo updated.</p>}
      <form className="group-form" onSubmit={save}>
        <label className="form-field">Display name<input value={form.name} required minLength={2} maxLength={60}
          onChange={event => change("name", event.target.value)} /></label>
        <label className="form-field">Username<input value={form.username} required pattern="[a-zA-Z0-9_]{3,24}"
          onChange={event => change("username", event.target.value)} /></label>
        <label className="form-field">Bio<textarea value={form.bio} rows={3} maxLength={160}
          onChange={event => change("bio", event.target.value)} /></label>
        <label className="form-field">Date of birth (optional)<input type="date" value={form.date_of_birth ?? ""} min="1900-01-01"
          onChange={event => change("date_of_birth", event.target.value || null)} /></label>
        <div className="profile-save"><Button type="submit" disabled={saving || photoProgress !== null}>Save profile</Button>
          {message && <span role="status">{message}</span>}
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
      </form>
    </section>
    <section className="settings-card"><h2>Delete account</h2>
      <p>Permanently delete your profile and sign out on all devices.</p>
      <div className="theme-options"><DeleteAccount /></div>
    </section>
  </>;
}

function DeleteAccount() {
  const account = useAccount();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await accountApi.deleteProfile(password);
      account.setProfile(null);
    } catch (failure) {
      if (isSignedOut(failure)) account.setProfile(null);
      else setError(describeApiError(failure));
    } finally {
      setPending(false);
    }
  }

  return <Dialog.Root open={open} onOpenChange={next => {
    if (pending) return;
    setOpen(next);
    setPassword("");
    setError("");
  }}>
    <Dialog.Trigger asChild><Button variant="outline">Delete account</Button></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-content">
        <div className="dialog-heading"><Dialog.Title>Delete your account?</Dialog.Title></div>
        <Dialog.Description className="info-description">Enter your password to confirm permanent deletion.</Dialog.Description>
        <form className="group-form" onSubmit={remove}>
          <label className="form-field">Password<input type="password" autoComplete="current-password" required
            value={password} onChange={event => setPassword(event.target.value)} /></label>
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="theme-options">
            <Dialog.Close asChild><Button variant="outline" disabled={pending}>Cancel</Button></Dialog.Close>
            <Button type="submit" disabled={pending}>Delete permanently</Button>
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
