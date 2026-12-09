from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import ValidationError
from pymongo.errors import PyMongoError

from .accounts import account_profile
from .chat_models import AttachmentId, AttachmentUpload, ChatMessage, ConversationId
from .chat_routes import ChatService, route_event
from .media import ATTACHMENT_MAX, PHOTO_MAX, Media, upload_form
from .messaging import Messaging
from .realtime import Realtime
from .routes import AccountService, CurrentUser, throttle
from .schemas import AccountProfile
from .security import ACCESS_COOKIE

router = APIRouter(prefix="/api", tags=["Media"])


async def refresh_contacts(chat: Messaging, realtime: Realtime, viewer: str) -> None:
    try:
        realtime.publish(await chat.peers(viewer), {"type": "refresh"})
    except PyMongoError:
        # The updated profile is also loaded on the next regular directory refresh.
        return


@router.post("/profile/photo")
async def upload_photo(
    request: Request, tasks: BackgroundTasks, user: CurrentUser, accounts: AccountService, chat: ChatService,
) -> AccountProfile:
    media: Media = request.app.state.media
    media.credentials()
    await throttle(request, accounts, "profile-photo", 10, user["_id"])
    async with upload_form(request, PHOTO_MAX) as (file, _):
        updated, old = await media.profile_photo(user, file)
    if old:
        tasks.add_task(media.discard_photo, old)
    tasks.add_task(refresh_contacts, chat, request.app.state.realtime, user["_id"])
    return account_profile(updated)


@router.post("/conversations/{chat_id}/attachments")
async def upload_attachment(
    chat_id: ConversationId, request: Request, user: CurrentUser, accounts: AccountService, chat: ChatService,
) -> ChatMessage:
    state = request.app.state
    media: Media = state.media
    media.credentials()
    viewer = user["_id"]
    await throttle(request, accounts, "attachments", 30, viewer)
    thread = await chat.require_chat(viewer, chat_id)
    chat.can_send(thread, viewer)
    if not thread.get("group"):
        await chat.existing_person(viewer, chat.other_member(thread, viewer))
    async with upload_form(request, ATTACHMENT_MAX) as (file, form):
        try:
            intent = AttachmentUpload.model_validate({"client_id": form.get("client_id"), "content": form.get("content", "")})
        except ValidationError:
            raise HTTPException(422, "The attachment message is invalid.") from None
        asset_id = await media.chat_upload(viewer, chat_id, str(intent.client_id), intent.content, file)
    await accounts.get_user(request.cookies.get(ACCESS_COOKIE))
    # The Cloudinary upload is staged until the same TCP router used by text
    # messages commits a message. Retrying either stage reuses the client ID.
    event = {
        "type": "message.send", "conversation_id": chat_id, "attachment_id": asset_id, **intent.model_dump(mode="json"),
    }
    notice = await route_event(state.tcp, state.realtime, viewer, event)
    return ChatMessage.model_validate(notice["message"])


@router.get("/conversations/{chat_id}/attachments/{asset_id}")
async def read_attachment(
    chat_id: ConversationId, asset_id: AttachmentId, request: Request, user: CurrentUser,
    chat: ChatService, download: bool = False,
) -> StreamingResponse:
    await chat.require_chat(user["_id"], chat_id)
    message = await chat.db.messages.find_one({"conversation_id": chat_id, "attachment.id": asset_id}, {"_id": 1})
    if not message:
        raise HTTPException(404, "Attachment unavailable.")
    asset = await chat.db.media.find_one({"_id": asset_id, "conversation_id": chat_id, "uploaded_at": {"$exists": True}})
    if not asset:
        raise HTTPException(404, "Attachment unavailable.")
    media: Media = request.app.state.media
    return await media.deliver(asset, download, request.headers.get("range"))
