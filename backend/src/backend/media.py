import logging
import re
from contextlib import asynccontextmanager
from dataclasses import dataclass
from hashlib import file_digest, sha256
from pathlib import PurePosixPath
from urllib.parse import quote
from uuid import uuid4
from zipfile import BadZipFile, ZipFile

import httpx
from cloudinary import uploader
from cloudinary.exceptions import Error as CloudinaryError
from cloudinary.utils import cloudinary_url
from fastapi import HTTPException, Request
from fastapi.responses import StreamingResponse
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException

from .config import Settings
from .database import Database, Document
from .security import now_utc, unauthorized

logger = logging.getLogger(__name__)
MIB = 1024 * 1024
PHOTO_MAX = 5 * MIB
ATTACHMENT_MAX = 25 * MIB
DOCUMENT_TYPES = {
    ".docx": ("word/", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ".xlsx": ("xl/", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    ".pptx": ("ppt/", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
}


@dataclass(frozen=True, slots=True)
class ValidatedFile:
    name: str
    kind: str
    mime_type: str
    extension: str
    size: int
    fingerprint: str

    @property
    def resource_type(self) -> str:
        return "raw" if self.kind == "document" else self.kind

    def metadata(self) -> Document:
        return {"name": self.name, "kind": self.kind, "mime_type": self.mime_type, "size": self.size}


def file_format(file: UploadFile, extension: str) -> tuple[str, str, str]:
    header = file.file.read(4096)
    file.file.seek(0)
    if header.startswith(b"\xff\xd8\xff"):
        return "image", "image/jpeg", "jpg"
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image", "image/png", "png"
    if header.startswith((b"GIF87a", b"GIF89a")):
        return "image", "image/gif", "gif"
    if header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return "image", "image/webp", "webp"
    if extension in (".mp4", ".mov") and header[4:8] == b"ftyp":
        return ("video", "video/quicktime", "mov") if extension == ".mov" else ("video", "video/mp4", "mp4")
    if extension == ".webm" and header.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in header[:1024]:
        return "video", "video/webm", "webm"
    if extension == ".pdf" and header.startswith(b"%PDF-"):
        return "document", "application/pdf", "pdf"
    if extension in DOCUMENT_TYPES and header.startswith(b"PK\x03\x04"):
        try:
            directory, mime = DOCUMENT_TYPES[extension]
            with ZipFile(file.file) as archive:
                if "[Content_Types].xml" in archive.namelist() and any(name.startswith(directory) for name in archive.namelist()):
                    return "document", mime, extension[1:]
        except BadZipFile:
            pass
        finally:
            file.file.seek(0)
    if extension == ".txt" and b"\x00" not in header:
        try:
            # The raw text is downloaded as a document. Check the whole file for valid UTF-8.
            file.file.read().decode("utf-8")
            return "document", "text/plain", "txt"
        except UnicodeDecodeError:
            pass
        finally:
            file.file.seek(0)
    raise HTTPException(415, "Choose a JPEG, PNG, WebP, GIF, MP4, MOV, WebM, PDF, Office document, or UTF-8 text file.")


def validate_file(file: UploadFile, photo: bool = False) -> ValidatedFile:
    size = file.size or 0
    if not size:
        raise HTTPException(400, "The file is empty.")
    if size > (PHOTO_MAX if photo else ATTACHMENT_MAX):
        raise HTTPException(413, "The selected file is too large.")
    basename = PurePosixPath((file.filename or "attachment").replace("\\", "/")).name
    name = "".join(character for character in basename if character.isprintable()) or "attachment"
    suffix = PurePosixPath(name).suffix
    if len(name) > 160:
        name = name[:160 - len(suffix)] + suffix if 0 < len(suffix) <= 12 else name[:160]
    kind, mime, extension = file_format(file, suffix.casefold())
    if photo and (kind != "image" or extension == "gif"):
        raise HTTPException(415, "Choose a JPEG, PNG, or WebP profile photo.")
    if kind != "video" and size > 10 * MIB:
        raise HTTPException(413, "Photos and documents are limited to 10 MB.")
    fingerprint = file_digest(file.file, "sha256").hexdigest()
    file.file.seek(0)
    return ValidatedFile(name, kind, mime, extension, size, fingerprint)


@asynccontextmanager
async def bounded_upload_form(request: Request, file_limit: int, max_files: int, max_fields: int):
    # Bound the multipart stream even when a client omits a Content-Length header.
    limit = file_limit + 64 * 1024
    count = 0
    too_large = False
    length = request.headers.get("content-length", "")
    if length.isdecimal() and int(length) > limit:
        raise HTTPException(413, "The selected file is too large.")

    async def receive():
        nonlocal count, too_large
        message = await request.receive()
        count += len(message.get("body", b""))
        if count > limit:
            too_large = True
            raise MultiPartException("The selected file is too large.")
        return message

    scoped = Request(request.scope, receive)
    try:
        async with scoped.form(max_files=max_files, max_fields=max_fields, max_part_size=20_000) as form:
            yield form
    except Exception:
        if too_large:
            raise HTTPException(413, "The selected file is too large.") from None
        raise


@asynccontextmanager
async def upload_form(request: Request, file_limit: int, max_fields: int = 2):
    async with bounded_upload_form(request, file_limit, 1, max_fields) as form:
        file = form.get("file")
        if not isinstance(file, UploadFile):
            raise HTTPException(422, "Choose a file to upload.")
        yield file, form


class Media:
    def __init__(self, settings: Settings, database: Database, http: httpx.AsyncClient) -> None:
        self.settings = settings
        self.db = database
        self.http = http

    def credentials(self) -> dict[str, str]:
        cloud, key, secret = self.settings.cloudinary_cloud_name, self.settings.cloudinary_api_key, self.settings.cloudinary_api_secret
        if not cloud or not key or not secret:
            raise HTTPException(503, "File uploads are currently unavailable.")
        return {"cloud_name": cloud, "api_key": key.get_secret_value(), "api_secret": secret.get_secret_value()}

    async def upload(self, file: UploadFile, public_id: str, resource_type: str, access: str, **options) -> Document:
        try:
            return await run_in_threadpool(
                uploader.upload, file.file, **self.credentials(), public_id=public_id, resource_type=resource_type,
                type=access, overwrite=False, timeout=45, **options,
            )
        except (CloudinaryError, OSError):
            logger.warning("Cloudinary rejected a CipherChat upload.")
            raise HTTPException(502, "Could not save this file. Try again or choose a smaller file.") from None

    async def discard_photo(self, public_id: str) -> None:
        await self.discard_asset(public_id, "image", "upload")

    async def discard_asset(self, public_id: str, resource_type: str, access: str) -> bool:
        try:
            result = await run_in_threadpool(
                uploader.destroy, public_id, **self.credentials(), resource_type=resource_type,
                type=access, invalidate=True, timeout=10,
            )
            return result.get("result") in ("ok", "not found")
        except (CloudinaryError, OSError, HTTPException):
            logger.warning("A CipherChat asset could not be removed from Cloudinary.")
            return False

    async def profile_photo(self, user: Document, file: UploadFile) -> tuple[Document, str | None]:
        actual = await run_in_threadpool(validate_file, file, True)
        public_id = f"cipherchat/profiles/{uuid4().hex}"
        result = await self.upload(file, public_id, "image", "upload", filename=f"photo.{actual.extension}", transformation={
            "width": 512, "height": 512, "crop": "fill", "gravity": "auto", "fetch_format": "webp",
        })
        updates = {"avatar_url": result["secure_url"], "avatar_asset": result["public_id"]}
        old = await self.db.users.find_one_and_update(
            {"_id": user["_id"], "credential_version": user["credential_version"]},
            {"$set": updates}, return_document=ReturnDocument.BEFORE,
        )
        if not old:
            await self.discard_photo(result["public_id"])
            raise unauthorized()
        return {**old, **updates}, old.get("avatar_asset")

    async def chat_upload(self, viewer: str, chat_id: str, client_id: str, caption: str, file: UploadFile) -> str:
        actual = await run_in_threadpool(validate_file, file)
        asset_id = sha256(f"{viewer}:{chat_id}:{client_id}".encode()).hexdigest()[:32]
        initial = {
            "_id": asset_id, "owner_id": viewer, "conversation_id": chat_id, "client_id": client_id,
            "caption": caption, "fingerprint": actual.fingerprint, "file": actual.metadata(),
        }
        try:
            row = await self.db.media.find_one_and_update(
                {"_id": asset_id}, {"$setOnInsert": initial}, upsert=True, return_document=ReturnDocument.AFTER,
            )
        except DuplicateKeyError:
            row = await self.db.media.find_one({"_id": asset_id})
        if not row or any(row[key] != initial[key] for key in ("caption", "fingerprint", "file")):
            raise HTTPException(409, "This upload identifier already belongs to another file.")
        if "uploaded_at" in row:
            return asset_id

        # Retries reuse the same private Cloudinary ID. Turning off overwrite prevents
        # concurrent or interrupted requests from replacing an already-uploaded asset.
        public_id = f"cipherchat/attachments/{asset_id}"
        if actual.resource_type == "raw":
            public_id += f".{actual.extension}"
        result = await self.upload(
            file, public_id, actual.resource_type, "authenticated", filename=f"attachment.{actual.extension}",
        )
        await self.db.media.update_one({"_id": asset_id}, {"$set": {
            "public_id": result["public_id"], "resource_type": actual.resource_type,
            "version": result.get("version"), "format": result.get("format") or actual.extension,
            "uploaded_at": now_utc(),
        }})
        return asset_id

    async def deliver(self, asset: Document, download: bool, byte_range: str | None) -> StreamingResponse:
        options = self.credentials()
        url, _ = cloudinary_url(
            asset["public_id"], cloud_name=options["cloud_name"], api_secret=options["api_secret"],
            type="authenticated", resource_type=asset["resource_type"], secure=True, sign_url=True,
            version=asset.get("version"), format=asset["format"] if asset["resource_type"] != "raw" else None,
        )
        request_headers = {}
        if byte_range:
            if not re.fullmatch(r"bytes=(?:[0-9]{1,16}-[0-9]{0,16}|-[0-9]{1,16})", byte_range):
                raise HTTPException(416, "Only a single byte range is supported.")
            request_headers["Range"] = byte_range
        try:
            request = self.http.build_request("GET", url, headers=request_headers, timeout=45)
            origin = await self.http.send(request, stream=True)
        except httpx.HTTPError:
            raise HTTPException(502, "The file is temporarily unavailable.") from None
        if origin.status_code not in (200, 206):
            status = origin.status_code
            content_range = origin.headers.get("content-range")
            await origin.aclose()
            if status == 416:
                raise HTTPException(416, "Requested range is unavailable.", headers={"Content-Range": content_range} if content_range else None)
            raise HTTPException(502, "This file could not be opened. Try again shortly.")

        media = asset["file"]
        disposition = "attachment" if download or media["kind"] == "document" else "inline"
        headers = {
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(media['name'], safe='')}",
            "X-Content-Type-Options": "nosniff",
        }
        for key in ("Content-Length", "Content-Range", "Accept-Ranges", "Content-Encoding"):
            if key in origin.headers:
                headers[key] = origin.headers[key]

        async def body():
            try:
                async for chunk in origin.aiter_raw():
                    yield chunk
            finally:
                await origin.aclose()

        return StreamingResponse(body(), status_code=origin.status_code, media_type=media["mime_type"], headers=headers)
