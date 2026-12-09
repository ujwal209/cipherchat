export const IMAGE_TYPES = ".jpg,.jpeg,.png,.webp,.gif";
export const ATTACHMENT_TYPES = `${IMAGE_TYPES},.mp4,.mov,.webm,.pdf,.docx,.xlsx,.pptx,.txt`;
export const PROFILE_PHOTO_TYPES = ".jpg,.jpeg,.png,.webp";

export function fileSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

export function fileExtension(file: File) {
  return file.name.toLowerCase().slice(file.name.lastIndexOf("."));
}

export function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
