import { FileText, ImageIcon, Paperclip, Send, Smile, Video, X } from "lucide-react";
import { Popover } from "radix-ui";
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { UploadStatus } from "@/components/media/upload-status";
import { describeApiError } from "@/lib/api";
import { ATTACHMENT_TYPES, IMAGE_TYPES, fileExtension, fileSize } from "@/lib/media-utils";
import { useWorkspace } from "@/lib/workspace-store";

const EmojiPicker = lazy(() => import("./emoji-picker"));

export function ChatComposer({ chatId, draft, change, beforeSend, sendText }: {
  chatId: string;
  draft: string;
  change: (value: string) => void;
  beforeSend: () => void;
  sendText: () => void;
}) {
  const sendAttachment = useWorkspace(state => state.sendAttachment);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadId = useRef<string | null>(null);
  const restoreCursor = useRef<number | null>(null);
  const inFlight = useRef(false);
  const [attachment, setAttachment] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!attachment || !IMAGE_TYPES.split(",").includes(fileExtension(attachment))) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(attachment);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [attachment]);

  function choose(file: File) {
    if (inFlight.current) return;
    const extension = fileExtension(file);
    const isVideo = [".mp4", ".mov", ".webm"].includes(extension);
    const maximum = isVideo ? 25 : 10;
    if (!ATTACHMENT_TYPES.split(",").includes(extension) || !file.size || file.size > maximum * 1024 * 1024) {
      setError(!file.size ? "This file is empty." : file.size > maximum * 1024 * 1024
        ? `This file exceeds the ${maximum} MB limit.` : "Choose a supported image, video, PDF, Office document, or text file.");
      return;
    }
    setAttachment(file);
    uploadId.current = null;
    setError("");
    input.current?.focus();
  }

  function edit(value: string) {
    if (value.trim() !== draft.trim()) uploadId.current = null;
    change(value);
  }

  function addEmoji(emoji: string) {
    const start = input.current?.selectionStart ?? draft.length;
    const end = input.current?.selectionEnd ?? draft.length;
    const text = draft.slice(0, start) + emoji + draft.slice(end);
    if (text.length > 4000) return;
    edit(text);
    restoreCursor.current = start + emoji.length;
    setEmojiOpen(false);
  }

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (inFlight.current || (!draft.trim() && !attachment)) return;
    beforeSend();
    if (!attachment) {
      sendText();
      input.current?.focus();
      return;
    }
    inFlight.current = true;
    uploadId.current ??= crypto.randomUUID();
    setProgress(0);
    setError("");
    try {
      await sendAttachment(chatId, attachment, uploadId.current, draft, setProgress);
      setAttachment(null);
      uploadId.current = null;
    } catch (failure) {
      setError(describeApiError(failure));
    } finally {
      inFlight.current = false;
      setProgress(null);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  const busy = progress !== null;
  const image = attachment && IMAGE_TYPES.split(",").includes(fileExtension(attachment));
  const video = attachment && [".mp4", ".mov", ".webm"].includes(fileExtension(attachment));
  const FileIcon = image ? ImageIcon : video ? Video : FileText;

  return <footer className="thread-footer">
    <form className={`composer${dragging ? " composer-dragging" : ""}`} onSubmit={submit}
      onDragOver={event => {
        if (!busy && event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={event => {
        event.preventDefault();
        setDragging(false);
        const [file] = event.dataTransfer.files;
        if (file) choose(file);
      }}>
      {attachment && <div className="composer-file">
        <span className="composer-file-thumb">{preview ? <img src={preview} alt="" /> : <FileIcon size={19} />}</span>
        <span className="composer-file-info"><strong>{attachment.name}</strong>
          <span>{fileSize(attachment.size)}</span>
        </span>
        <Button variant="ghost" size="icon" aria-label="Remove attachment" disabled={busy} onClick={() => {
          setAttachment(null);
          uploadId.current = null;
          setError("");
        }}><X size={17} /></Button>
      </div>}
      {progress !== null && <UploadStatus progress={progress} label="Uploading attachment" finishing="Preparing your message" />}
      {error && <p className="composer-error" role="alert">{error}</p>}
      <div className="composer-controls">
        <input ref={fileInput} type="file" accept={ATTACHMENT_TYPES} hidden onChange={event => {
          const file = event.target.files?.[0];
          if (file) choose(file);
          event.target.value = "";
        }} />
        <Popover.Root open={emojiOpen} onOpenChange={setEmojiOpen}>
          <Popover.Trigger asChild>
            <Button variant="ghost" size="icon" aria-label="Choose emoji" title="Emoji" disabled={busy}><Smile size={20} /></Button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="emoji-popover" align="start" side="top" sideOffset={12} collisionPadding={10}
              aria-label="Emoji picker" onCloseAutoFocus={event => {
                if (restoreCursor.current === null) return;
                event.preventDefault();
                const position = restoreCursor.current;
                restoreCursor.current = null;
                requestAnimationFrame(() => {
                  input.current?.focus();
                  input.current?.setSelectionRange(position, position);
                });
              }}>
              <Suspense fallback={<p className="emoji-loading" role="status">Loading emoji…</p>}><EmojiPicker select={addEmoji} /></Suspense>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <Button variant="ghost" size="icon" aria-label="Attach a photo, video, or document" title="Attach file" disabled={busy}
          onClick={() => fileInput.current?.click()}><Paperclip size={20} /></Button>
        <textarea ref={input} rows={1} value={draft} disabled={busy} maxLength={4000}
          placeholder={attachment ? "Add a caption…" : "Write a message…"} aria-label={attachment ? "Add a caption" : "Write a message"}
          onChange={event => edit(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }} />
        <Button type="submit" size="icon" className="composer-send" aria-label="Send message" title="Send message"
          disabled={busy || (!draft.trim() && !attachment)}><Send size={17} /></Button>
      </div>
    </form>
  </footer>;
}
