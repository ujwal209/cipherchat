import { Download, FileText, ImageIcon, Maximize, Video } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { accountApi } from "@/lib/account-api";
import { describeApiError } from "@/lib/api";
import { attachmentUrl, chatApi } from "@/lib/chat-api";
import { fileSize, saveFile } from "@/lib/media-utils";
import type { Attachment } from "@/lib/models";
import { usePhotoViewer, type ViewablePhoto } from "@/components/media/photo-viewer";
import { useWorkspace } from "@/lib/workspace-store";

function toPhoto(chatId: string, file: Attachment): ViewablePhoto {
  return {
    id: file.id, name: file.name, thumbnail: attachmentUrl(chatId, file.id),
    load: signal => chatApi.previewAttachment(chatId, file.id, signal),
  };
}

export function MessageAttachment({ chatId, file }: { chatId: string; file: Attachment }) {
  const openPhoto = usePhotoViewer();
  const attempted = useRef(false);
  const [retry, setRetry] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const src = attachmentUrl(chatId, file.id) + (retry ? "?retry=1" : "");
  const Icon = file.kind === "image" ? ImageIcon : file.kind === "video" ? Video : FileText;

  async function recoverPreview() {
    if (attempted.current) {
      setUnavailable(true);
      return;
    }
    attempted.current = true;
    try {
      await accountApi.restore();
      setRetry(true);
    } catch {
      setUnavailable(true);
    }
  }

  async function download() {
    setSaving(true);
    setError("");
    try {
      const response = await chatApi.downloadAttachment(chatId, file.id);
      saveFile(response, file.name);
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      setSaving(false);
    }
  }

  function viewPhoto() {
    const history = useWorkspace.getState().threads[chatId]?.messages ?? [];
    const photos = history.flatMap(({ attachment }) => attachment?.kind === "image" ? [toPhoto(chatId, attachment)] : []);
    if (!photos.some(photo => file.id === photo.id)) photos.push(toPhoto(chatId, file));
    openPhoto(photos, file.id);
  }

  return <div className="message-attachment">
    {file.kind === "image" && <button type="button" className="photo-attachment-trigger" aria-label={`Open ${file.name} in photo viewer`} onClick={viewPhoto}>
      {!unavailable ? <img className="attachment-preview" src={src} alt="" loading="lazy" onError={() => void recoverPreview()} />
        : <span className="photo-preview-fallback"><ImageIcon size={22} />Open photo</span>}
      <span className="photo-attachment-expand" aria-hidden="true"><Maximize size={15} /></span>
    </button>}
    {file.kind === "video" && !unavailable && <video className="attachment-preview" src={src}
      controls playsInline preload="metadata" onError={() => void recoverPreview()} aria-label={file.name} />}
    <div className="attachment-label">
      <Icon size={17} aria-hidden="true" />
      <div><strong title={file.name}>{file.name}</strong><span>{unavailable ? "Preview unavailable" : fileSize(file.size)}</span></div>
      <Button variant="ghost" size="icon" aria-label={`Download ${file.name}`} title="Download file" disabled={saving}
        onClick={() => void download()}><Download size={17} /></Button>
    </div>
    {error && <span className="composer-error" role="alert">{error}</span>}
  </div>;
}
