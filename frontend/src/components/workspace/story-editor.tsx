import { Eye, ImagePlus, Plus, Type, Video, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AppLoader } from "@/components/ui/app-loader";
import { UploadStatus } from "@/components/media/upload-status";
import { Button } from "@/components/ui/button";
import { describeApiError } from "@/lib/api";
import { fileExtension, fileSize, IMAGE_TYPES } from "@/lib/media-utils";
import { storyApi, type Story, type StoryColor, type StoryDraft } from "@/lib/social-api";

const colors: { id: StoryColor; name: string }[] = [
  { id: "forest", name: "Forest" }, { id: "graphite", name: "Graphite" },
  { id: "clay", name: "Clay" }, { id: "sand", name: "Sand" },
];
const modes = [
  { id: "text", title: "Text", Icon: Type }, { id: "photo", title: "Photo", Icon: ImagePlus },
  { id: "video", title: "Video", Icon: Video },
] as const;
const limits = { photo: 10, video: 25 };
const extensions = { photo: IMAGE_TYPES, video: ".mp4,.webm,.mov" };
const initialDraft: StoryDraft = { text: "", color: "forest", privacy: "contacts" };
type Mode = typeof modes[number]["id"];

export function StoryEditor({ onCreated }: { onCreated: (story: Story) => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("text");
  const [draft, setDraft] = useState<StoryDraft>(initialDraft);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const possible = mode === "text" ? Boolean(draft.text.trim()) : !!file;

  useEffect(() => {
    if (!file) { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function choose(value: File) {
    if (mode === "text") return;
    const limit = limits[mode];
    if (!extensions[mode].split(",").includes(fileExtension(value)) || value.size === 0 || value.size > limit * 1024 * 1024) {
      setError(`Choose a supported ${mode} up to ${limit} MB.`);
      return;
    }
    setError("");
    setFile(value);
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!possible || sending.current) return;
    sending.current = true;
    setProgress(0);
    setError("");
    try {
      onCreated(await storyApi.create(draft, file, setProgress));
      setOpen(false);
      setMode("text");
      setDraft(initialDraft);
      setFile(null);
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      sending.current = false;
      setProgress(null);
    }
  }

  return <Dialog.Root open={open} onOpenChange={value => { if (!sending.current) setOpen(value); }}>
    <Dialog.Trigger asChild><Button><Plus size={17} /> New story</Button></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-content status-editor">
        <header className="dialog-heading"><Dialog.Title>New story</Dialog.Title>
          <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close" disabled={progress !== null}><X size={19} /></Button></Dialog.Close>
        </header>
        <Dialog.Description className="info-description">Share an update that disappears after 24 hours.</Dialog.Description>
        <form onSubmit={publish}>
          <fieldset className="status-editor-body" disabled={progress !== null}>
            <div className="status-editor-fields">
              <div className="status-mode-tabs" role="group" aria-label="Story type">
                {modes.map(({ id, title, Icon }) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => {
                  if (mode !== id) { setMode(id); setFile(null); setError(""); }
                }}><Icon size={17} />{title}</button>)}
              </div>
              {mode !== "text" && <div className="status-file-picker" onDragOver={event => event.preventDefault()}
                onDrop={event => { event.preventDefault(); if (event.dataTransfer.files[0]) choose(event.dataTransfer.files[0]); }}>
                <input ref={fileInput} hidden type="file" accept={extensions[mode]} onChange={event => {
                  const selected = event.target.files?.[0];
                  if (selected) choose(selected);
                  event.target.value = "";
                }} />
                <Button type="button" variant="outline" size="small" onClick={() => fileInput.current?.click()}>
                  {mode === "photo" ? <ImagePlus size={17} /> : <Video size={17} />}
                  {file ? `Change ${mode}` : `Choose ${mode}`}
                </Button>
                <small title={file?.name}>{file ? `${file.name} · ${fileSize(file.size)}` : `Drag a file here · Up to ${limits[mode]} MB`}</small>
                {file && <Button size="icon" variant="ghost" aria-label="Remove story media" onClick={() => setFile(null)}><X size={15} /></Button>}
              </div>}
              <label className="form-field">{mode === "text" ? "Story text" : "Caption (optional)"}
                <textarea rows={mode === "text" ? 4 : 3} maxLength={500} value={draft.text}
                  placeholder={mode === "text" ? "What would you like to share?" : "Add a caption…"}
                  onChange={event => setDraft({ ...draft, text: event.target.value })} />
              </label>
              {mode === "text" && <div className="story-swatches" aria-label="Background color">
                {colors.map(color => <button key={color.id} data-color={color.id} type="button" aria-label={color.name}
                  aria-pressed={draft.color === color.id} onClick={() => setDraft({ ...draft, color: color.id })} />)}
              </div>}
              <label className="form-field"><span className="status-audience"><Eye size={15} />Audience</span>
                <select value={draft.privacy} onChange={event => setDraft({
                  ...draft, privacy: event.target.value === "only_me" ? "only_me" : "contacts",
                })}>
                  <option value="contacts">My saved contacts</option><option value="only_me">Only me</option>
                </select>
              </label>
            </div>
            <div className="status-editor-preview">
              <span>Preview</span>
              <div className="status-preview-stage" data-color={draft.color} data-media={mode !== "text" || undefined}>
                {mode !== "text" && preview && (mode === "photo" ? <img src={preview} alt="Story preview" />
                  : <video src={preview} controls playsInline muted aria-label="Story video preview" />)}
                {mode === "text" && <p>{draft.text.trim() || "Your text appears here"}</p>}
                {mode === "photo" && !preview && <ImagePlus size={28} aria-label="Photo preview" />}
                {mode === "video" && !preview && <Video size={28} aria-label="Video preview" />}
                {mode !== "text" && preview && draft.text.trim() && <small>{draft.text}</small>}
              </div>
            </div>
          </fieldset>
          <footer className="status-editor-footer">
            <div>
              {progress !== null && (file ? <UploadStatus progress={progress} label="Uploading story" finishing="Publishing your story" />
                : <AppLoader size="inline" label="Publishing story" />)}
              {error && <p className="field-error" role="alert">{error}</p>}
            </div>
            <Button type="submit" disabled={!possible || progress !== null}>Publish story</Button>
          </footer>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
