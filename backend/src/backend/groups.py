import json
from datetime import timedelta
from secrets import token_urlsafe
from typing import Annotated, Literal
from uuid import uuid4

from bson import ObjectId
from cloudinary.utils import cloudinary_url
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from pydantic import BaseModel, Field, StringConstraints, UUID4, ValidationError
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from .chat_models import ConversationId, ConversationSummary, GroupInfo, Person, UserId
from .chat_routes import ChatService
from .database import Document
from .media import PHOTO_MAX, Media, ValidatedFile, bounded_upload_form, upload_form, validate_file
from .messaging import PEOPLE_FIELDS, VISIBLE_ACCOUNT, Messaging
from .routes import AccountService, CurrentUser, throttle
from .security import digest_token, now_utc

router = APIRouter(prefix="/api/groups", tags=["Groups"])
GROUP_LIMIT = 50
GroupName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=70)]
GroupDescription = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
GroupTopic = Annotated[str, StringConstraints(strip_whitespace=True, max_length=60)]
Placement = Literal["photo", "banner"]


class NewGroup(BaseModel):
    name: GroupName
    description: GroupDescription = ""
    topic: GroupTopic = ""
    admins_only: bool = False
    client_id: UUID4 | None = None
    members: list[UserId] = Field(min_length=1, max_length=GROUP_LIMIT - 1)


class GroupChange(BaseModel):
    action: Literal["details", "add", "remove", "promote", "demote", "transfer", "leave", "delete"]
    name: GroupName | None = None
    description: GroupDescription | None = None
    topic: GroupTopic | None = None
    admins_only: bool | None = None
    member: UserId | None = None
    members: list[UserId] = Field(default_factory=list, max_length=GROUP_LIMIT - 1)


class Invite(BaseModel):
    token: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{43}$")]


class GroupDetail(BaseModel):
    group: GroupInfo
    members: list[Person]


async def require_group(chat: Messaging, viewer: str, identity: str) -> Document:
    thread = await chat.require_chat(viewer, identity)
    if not thread.get("group"):
        raise HTTPException(404, "Group unavailable.")
    return thread


def is_admin(group: Document, viewer: str) -> bool:
    return viewer == group["owner_id"] or viewer in group.get("admins", [])


def can_manage(group: Document, viewer: str) -> None:
    if not is_admin(group, viewer):
        raise HTTPException(403, "Only group admins can do that.")


async def known_members(chat: Messaging, identities: set[str]) -> None:
    count = await chat.db.users.count_documents({"_id": {"$in": list(identities)}, **VISIBLE_ACCOUNT})
    if count != len(identities):
        raise HTTPException(404, "A selected account is no longer available.")


async def announce(chat: Messaging, thread: Document, text: str) -> None:
    try:
        now, identity = now_utc(), ObjectId()
        await chat.db.messages.insert_one({
            "_id": identity, "conversation_id": thread["_id"], "sender_id": "system",
            "client_id": uuid4().hex, "sent_at": now, "content": text, "system": True,
        })
        await chat.db.conversations.update_one({
            "_id": thread["_id"], "$or": [{"last_message_id": None}, {"last_message_id": {"$lt": identity}}],
        }, {"$set": {"last_message_id": identity, "updated_at": now}})
    except PyMongoError:
        # Membership is already committed. A failed announcement must not undo it.
        return


async def apply(chat: Messaging, thread: Document, changes: Document) -> Document:
    updated = await chat.db.conversations.find_one_and_update({
        "_id": thread["_id"], "group_revision": thread["group_revision"],
    }, {**changes, "$inc": {"group_revision": 1}}, return_document=ReturnDocument.AFTER)
    if not updated:
        raise HTTPException(409, "The group changed. Refresh and try again.")
    return updated


async def upload_artwork(
    media: Media, placement: Placement, public_id: str, file: UploadFile, actual: ValidatedFile,
) -> Document:
    width, height = (1280, 480) if placement == "banner" else (512, 512)
    asset = await media.upload(
        file, public_id, "image", "upload", filename=f"{placement}.{actual.extension}",
        transformation={"width": width, "height": height, "crop": "fill", "gravity": "auto"},
    )
    key = "banner" if placement == "banner" else "avatar"
    saved_id = asset.get("public_id", public_id)
    url = asset.get("secure_url") or cloudinary_url(
        saved_id, cloud_name=media.credentials()["cloud_name"], secure=True,
        version=asset.get("version"), format=asset.get("format") or actual.extension,
    )[0]
    return {f"{key}_asset": saved_id, f"{key}_url": url}


async def build_group(
    form: NewGroup, request: Request, user: Document, chat: Messaging, uploads: dict[Placement, UploadFile],
) -> ConversationSummary:
    viewer = user["_id"]
    members = set(form.members) - {viewer}
    if not members:
        raise HTTPException(422, "Select at least one other member.")
    identity = digest_token(f"group:{viewer}:{form.client_id}")[:32] if form.client_id else uuid4().hex
    validated = {kind: await run_in_threadpool(validate_file, file, True) for kind, file in uploads.items()}
    payload = form.model_dump(exclude={"members", "client_id"})
    fingerprint = digest_token(json.dumps({
        **payload, "members": sorted(members), "files": {kind: file.fingerprint for kind, file in validated.items()},
    }, sort_keys=True))
    existing = await chat.db.conversations.find_one({"_id": identity}, {"creation_digest": 1})
    if existing:
        if existing.get("creation_digest") != fingerprint:
            raise HTTPException(409, "This creation request already belongs to another group.")
        return await chat.summary(viewer, identity)
    await known_members(chat, members)

    media: Media = request.app.state.media
    artwork = {}
    for kind, file in uploads.items():
        # A retry uses the same Cloudinary public ID without overwriting the staged upload.
        actual = validated[kind]
        artwork.update(await upload_artwork(media, kind, f"cipherchat/groups/{identity}/{kind}-{actual.fingerprint[:16]}", file, actual))
    row = {
        "_id": identity, "members": sorted({viewer, *members}), "updated_at": now_utc(), "last_message_id": None,
        "group_revision": 1, "creation_digest": fingerprint, "group": {
            **payload, **artwork, "owner_id": viewer, "admins": [],
        },
    }
    try:
        await chat.db.conversations.insert_one(row)
    except DuplicateKeyError:
        previous = await chat.db.conversations.find_one({"_id": identity}, {"creation_digest": 1})
        if previous and previous.get("creation_digest") == fingerprint:
            return await chat.summary(viewer, identity)
        raise HTTPException(409, "This creation request already belongs to another group.") from None
    await announce(chat, row, f"{user['name']} created the group.")
    request.app.state.realtime.publish(set(row["members"]), {"type": "refresh", "conversation_id": identity})
    return await chat.summary(viewer, identity)


@router.post("", status_code=201)
async def create_group(request: Request, user: CurrentUser, chat: ChatService, accounts: AccountService) -> ConversationSummary:
    await throttle(request, accounts, "create-group", 10, user["_id"])
    if request.headers.get("content-type", "").startswith("multipart/form-data"):
        async with bounded_upload_form(request, 2 * PHOTO_MAX, 2, 1) as fields:
            raw = fields.get("group")
            try:
                form = NewGroup.model_validate_json(raw if isinstance(raw, str) else "{}")
            except ValidationError:
                raise HTTPException(422, "Check the group name, details, and selected members.") from None
            uploads: dict[Placement, UploadFile] = {}
            for placement in ("photo", "banner"):
                value = fields.get(placement)
                if isinstance(value, UploadFile):
                    uploads[placement] = value
            return await build_group(form, request, user, chat, uploads)
    try:
        form = NewGroup.model_validate(await request.json())
    except ValueError:
        raise HTTPException(422, "Check the group name, details, and selected members.") from None
    return await build_group(form, request, user, chat, {})

@router.get("/{identity}")
async def details(identity: ConversationId, user: CurrentUser, chat: ChatService) -> GroupDetail:
    thread = await require_group(chat, user["_id"], identity)
    rows = await chat.db.users.find({"_id": {"$in": thread["members"]}}, PEOPLE_FIELDS).sort("name", 1).to_list()
    group = chat.group_info(thread)
    assert group
    return GroupDetail(group=group, members=[chat.person(row) for row in rows])


@router.patch("/{identity}", status_code=204)
async def manage(
    identity: ConversationId, form: GroupChange, request: Request, user: CurrentUser, chat: ChatService, tasks: BackgroundTasks,
) -> None:
    viewer = user["_id"]
    thread = await require_group(chat, viewer, identity)
    group, members = thread["group"], set(thread["members"])
    owner = group["owner_id"]
    admins = set(group.get("admins", []))
    action = form.action
    announcement = ""
    changes: Document = {}
    if action == "leave":
        if viewer == owner:
            raise HTTPException(409, "Transfer ownership or delete the group first.")
        members.remove(viewer)
        admins.discard(viewer)
        changes["$unset"] = {f"state.{viewer}": ""}
        announcement = f"{user['name']} left the group."
    elif action == "delete":
        if viewer != owner:
            raise HTTPException(403, "Only the owner can delete this group.")
        members.clear()
        changes["$unset"] = {"invite": ""}
        for field in ("avatar_asset", "banner_asset"):
            if asset := group.get(field):
                tasks.add_task(request.app.state.media.discard_photo, asset)
    elif action == "details":
        can_manage(group, viewer)
        for field in ("name", "topic", "description", "admins_only"):
            if (value := getattr(form, field)) is not None:
                group[field] = value
    elif action == "add":
        can_manage(group, viewer)
        added = set(form.members) - members
        if len(added | members) > GROUP_LIMIT:
            raise HTTPException(422, f"Groups can have up to {GROUP_LIMIT} members.")
        if not added:
            return
        await known_members(chat, added)
        members.update(added)
        announcement = f"{user['name']} added {len(added)} member{'s' if len(added) != 1 else ''}."
    else:
        target = form.member
        if not target or target not in members or target in (owner, viewer):
            raise HTTPException(422, "Select another group member.")
        if action == "remove":
            can_manage(group, viewer)
            if target in admins and viewer != owner:
                raise HTTPException(403, "Only the owner can remove an admin.")
            members.remove(target)
            admins.discard(target)
            changes["$unset"] = {f"state.{target}": ""}
            announcement = f"{user['name']} removed a member."
        else:
            if viewer != owner:
                raise HTTPException(403, "Only the owner can change member roles.")
            if action == "promote":
                admins.add(target)
            elif action == "demote":
                admins.discard(target)
            else:
                admins.add(viewer)
                admins.discard(target)
                group["owner_id"] = target
    group["admins"] = sorted(admins)
    changes["$set"] = {"members": sorted(members), "group": group}
    updated = await apply(chat, thread, changes)
    if announcement:
        await announce(chat, updated, announcement)
    request.app.state.realtime.publish(set(thread["members"]) | members, {"type": "refresh", "conversation_id": identity})


@router.post("/{identity}/invite")
async def invite(identity: ConversationId, user: CurrentUser, chat: ChatService) -> Invite:
    thread = await require_group(chat, user["_id"], identity)
    can_manage(thread["group"], user["_id"])
    token = token_urlsafe(32)
    await apply(chat, thread, {"$set": {"invite": {
        "digest": digest_token(token), "expires_at": now_utc() + timedelta(days=7),
    }}})
    return Invite(token=token)


@router.post("/join")
async def join(
    form: Invite, request: Request, user: CurrentUser, chat: ChatService, accounts: AccountService,
) -> ConversationSummary:
    viewer = user["_id"]
    await throttle(request, accounts, "group-join", 20, viewer)
    thread = await chat.db.conversations.find_one({
        "invite.digest": digest_token(form.token), "invite.expires_at": {"$gt": now_utc()}, "members.0": {"$exists": True},
    })
    if not thread:
        raise HTTPException(404, "This invitation is invalid or expired.")
    if viewer not in thread["members"]:
        if len(thread["members"]) >= GROUP_LIMIT:
            raise HTTPException(409, "This group is full.")
        thread = await apply(chat, thread, {"$addToSet": {"members": viewer}})
        await announce(chat, thread, f"{user['name']} joined the group.")
        request.app.state.realtime.publish(set(thread["members"]), {"type": "refresh", "conversation_id": thread["_id"]})
    return await chat.summary(viewer, thread["_id"])


@router.post("/{identity}/photo", status_code=204)
async def photo(
    identity: ConversationId, request: Request, user: CurrentUser, chat: ChatService,
    accounts: AccountService, tasks: BackgroundTasks, placement: Placement = "photo",
) -> None:
    viewer = user["_id"]
    thread = await require_group(chat, viewer, identity)
    can_manage(thread["group"], viewer)
    await throttle(request, accounts, "group-photo", 10, viewer)
    media: Media = request.app.state.media
    async with upload_form(request, PHOTO_MAX) as (file, _):
        actual = await run_in_threadpool(validate_file, file, True)
        artwork = await upload_artwork(media, placement, f"cipherchat/groups/{identity}/{uuid4().hex}", file, actual)
    key = "banner" if placement == "banner" else "avatar"
    try:
        await apply(chat, thread, {"$set": {f"group.{field}": value for field, value in artwork.items()}})
    except HTTPException:
        await media.discard_photo(artwork[f"{key}_asset"])
        raise
    if old := thread["group"].get(f"{key}_asset"):
        tasks.add_task(media.discard_photo, old)
    request.app.state.realtime.publish(set(thread["members"]), {"type": "refresh", "conversation_id": identity})
