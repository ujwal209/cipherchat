import asyncio
from datetime import datetime, timedelta
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, StringConstraints, ValidationError
from pymongo.errors import DuplicateKeyError, PyMongoError
from starlette.concurrency import run_in_threadpool

from .chat_models import Attachment, ChatMessage, ConversationId, Person, SendMessage
from .chat_routes import ChatService, route_event
from .database import Document
from .media import ATTACHMENT_MAX, Media, upload_form, validate_file
from .messaging import PEOPLE_FIELDS, Messaging
from .routes import AccountService, CurrentUser, throttle
from .security import now_utc

router = APIRouter(prefix="/api/stories", tags=["Stories"])


class StoryDraft(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""
    color: Literal["forest", "graphite", "clay", "sand"] = "forest"
    privacy: Literal["contacts", "only_me"] = "contacts"


class Story(BaseModel):
    id: str
    owner: Person
    text: str
    color: str
    privacy: str
    created_at: datetime
    expires_at: datetime
    attachment: Attachment | None = None
    seen: bool = False


def serialize(row: Document, owner: Person, seen: bool = False) -> Story:
    return Story(
        id=row["_id"], owner=owner, text=row["text"], color=row["color"], privacy=row["privacy"],
        created_at=row["created_at"], expires_at=row["expires_at"], seen=seen,
        attachment=Attachment.model_validate(row["attachment"]) if row.get("attachment") else None,
    )


async def visible_story(chat: Messaging, identity: str, viewer: str) -> Document:
    row = await chat.db.stories.find_one({"_id": identity, "expires_at": {"$gt": now_utc()}})
    if row and row["owner_id"] == viewer:
        return row
    if row and row["privacy"] == "contacts" and await chat.db.contacts.find_one({
        "owner_id": row["owner_id"], "contact_id": viewer,
    }, {"_id": 1}):
        return row
    raise HTTPException(404, "This story has expired or is unavailable.")


@router.get("")
async def list_stories(user: CurrentUser, chat: ChatService) -> list[Story]:
    viewer = user["_id"]
    contacts = await chat.db.contacts.distinct("owner_id", {"contact_id": viewer})
    rows = await chat.db.stories.find({
        "expires_at": {"$gt": now_utc()},
        "$or": [{"owner_id": viewer}, {"owner_id": {"$in": contacts}, "privacy": "contacts"}],
    }).sort("created_at", 1).limit(150).to_list()
    owners = {row["owner_id"] for row in rows}
    people = {row["_id"]: chat.person(row) async for row in chat.db.users.find({"_id": {"$in": list(owners)}}, PEOPLE_FIELDS)}
    seen = set(await chat.db.story_views.distinct("story_id", {"viewer_id": viewer, "story_id": {"$in": [row["_id"] for row in rows]}}))
    return [serialize(row, people[row["owner_id"]], row["_id"] in seen) for row in rows if row["owner_id"] in people]


@router.post("", status_code=201)
async def create_story(
    request: Request, user: CurrentUser, chat: ChatService, accounts: AccountService,
) -> Story:
    await throttle(request, accounts, "story-create", 20, user["_id"])
    identity = uuid4().hex
    now = now_utc()
    row: Document = {"_id": identity, "owner_id": user["_id"], "created_at": now, "expires_at": now + timedelta(hours=24)}
    if request.headers.get("content-type", "").startswith("multipart/form-data"):
        media: Media = request.app.state.media
        async with upload_form(request, ATTACHMENT_MAX, max_fields=3) as (file, form):
            try:
                draft = StoryDraft.model_validate({key: form[key] for key in ("text", "color", "privacy") if key in form})
            except ValidationError:
                raise HTTPException(422, "Check the story caption and privacy settings.") from None
            actual = await run_in_threadpool(validate_file, file)
            if actual.kind == "document":
                raise HTTPException(415, "Choose a photo or video for your story.")
            asset = await media.upload(file, f"cipherchat/stories/{identity}", actual.resource_type, "authenticated",
                                       filename=f"story.{actual.extension}")
        row["attachment"] = Attachment(id=identity, **actual.metadata()).model_dump()
        await chat.db.story_assets.insert_one({
            "_id": identity, "public_id": asset["public_id"], "version": asset.get("version"),
            "resource_type": actual.resource_type, "format": asset.get("format") or actual.extension,
            "file": actual.metadata(), "expires_at": row["expires_at"],
        })
    else:
        try:
            payload = bytearray()
            async for chunk in request.stream():
                if len(payload) + len(chunk) > 8_000:
                    raise HTTPException(413, "Story text is too large.")
                payload.extend(chunk)
            draft = StoryDraft.model_validate_json(payload)
        except ValidationError:
            raise HTTPException(422, "Check the story text and privacy settings.") from None
        if not draft.text:
            raise HTTPException(422, "Write something or add a photo or video.")
    row.update(draft.model_dump())
    await chat.db.stories.insert_one(row)
    return serialize(row, chat.person(user))


@router.get("/{identity}/media")
async def view_media(identity: ConversationId, request: Request, user: CurrentUser, chat: ChatService) -> StreamingResponse:
    await visible_story(chat, identity, user["_id"])
    asset = await chat.db.story_assets.find_one({"_id": identity, "expires_at": {"$gt": now_utc()}})
    if not asset:
        raise HTTPException(404, "Story media unavailable.")
    return await request.app.state.media.deliver(asset, False, request.headers.get("range"))


@router.post("/{identity}/view", status_code=204)
async def record_view(identity: ConversationId, user: CurrentUser, chat: ChatService) -> None:
    row = await visible_story(chat, identity, user["_id"])
    if user["_id"] == row["owner_id"]:
        return
    try:
        await chat.db.story_views.update_one({"_id": f"{identity}:{user['_id']}"}, {"$setOnInsert": {
            "story_id": identity, "viewer_id": user["_id"], "viewed_at": now_utc(), "expires_at": row["expires_at"],
        }}, upsert=True)
    except DuplicateKeyError:
        pass


@router.get("/{identity}/viewers")
async def viewers(identity: ConversationId, user: CurrentUser, chat: ChatService) -> list[Person]:
    row = await visible_story(chat, identity, user["_id"])
    if row["owner_id"] != user["_id"]:
        raise HTTPException(403, "Only the story owner can see viewers.")
    views = await chat.db.story_views.find({"story_id": identity}).sort("viewed_at", -1).limit(100).to_list()
    people = {person["_id"]: chat.person(person) async for person in chat.db.users.find(
        {"_id": {"$in": [view["viewer_id"] for view in views]}}, PEOPLE_FIELDS,
    )}
    return [people[view["viewer_id"]] for view in views if view["viewer_id"] in people]


@router.delete("/{identity}", status_code=204)
async def delete_story(identity: ConversationId, user: CurrentUser, chat: ChatService) -> None:
    deleted = await chat.db.stories.find_one_and_delete({"_id": identity, "owner_id": user["_id"]})
    if not deleted:
        raise HTTPException(404, "Story unavailable.")
    await chat.db.story_assets.update_one({"_id": identity}, {"$set": {"expires_at": now_utc()}})


@router.post("/{identity}/reply")
async def reply(
    identity: ConversationId, form: SendMessage, request: Request, user: CurrentUser, chat: ChatService,
    accounts: AccountService,
) -> ChatMessage:
    viewer = user["_id"]
    await throttle(request, accounts, "story-reply", 50, viewer)
    row = await visible_story(chat, identity, viewer)
    if row["owner_id"] == viewer or not form.content or form.attachment_id:
        raise HTTPException(422, "Write a reply to a contact's story.")
    conversation = await chat.start(viewer, row["owner_id"])
    notice = await route_event(request.app.state.tcp, request.app.state.realtime, viewer, {
        "type": "message.send", "conversation_id": conversation.id, **form.model_dump(mode="json"),
    })
    return ChatMessage.model_validate(notice["message"])


async def purge_story_media(media: Media) -> None:
    while True:
        if media.settings.media_enabled:
            try:
                assets = await media.db.story_assets.find({"expires_at": {"$lte": now_utc()}}).sort("expires_at", 1).limit(20).to_list()
                for asset in assets:
                    if await media.discard_asset(asset["public_id"], asset["resource_type"], "authenticated"):
                        await media.db.story_assets.delete_one({"_id": asset["_id"]})
            except PyMongoError:
                pass
        await asyncio.sleep(120)
