import asyncio
from datetime import datetime, timedelta
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, StringConstraints, ValidationError, model_validator
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError

from .chat_models import ConversationId, Person
from .config import Settings
from .database import Document
from .messaging import PEOPLE_FIELDS, Messaging
from .realtime import Realtime
from .routes import AccountService, CurrentUser, throttle
from .security import now_utc

router = APIRouter(prefix="/api/calls", tags=["Calls"])
ACTIVE = ("ringing", "accepted")


class CallStart(BaseModel):
    conversation_id: ConversationId
    kind: Literal["voice", "video"]


class CallAction(BaseModel):
    action: Literal["accept", "decline", "end"]


class Description(BaseModel):
    type: Literal["offer", "answer"]
    sdp: Annotated[str, StringConstraints(min_length=1, max_length=24_000)]


class Candidate(BaseModel):
    candidate: Annotated[str, StringConstraints(min_length=1, max_length=2_000)]
    sdpMid: Annotated[str, StringConstraints(max_length=80)] | None = None
    sdpMLineIndex: int | None = None
    usernameFragment: Annotated[str, StringConstraints(max_length=80)] | None = None


class CallSignal(BaseModel):
    type: Literal["call.signal"]
    call_id: ConversationId
    description: Description | None = None
    candidate: Candidate | None = None

    @model_validator(mode="after")
    def payload(self) -> "CallSignal":
        if bool(self.description) == bool(self.candidate):
            raise ValueError("Send a description or a candidate.")
        return self


class CallSummary(BaseModel):
    id: str
    conversation_id: str
    caller_id: str
    recipient_id: str
    peer: Person | None
    kind: Literal["voice", "video"]
    status: Literal["ringing", "accepted", "declined", "ended", "cancelled", "missed"]
    created_at: datetime
    accepted_at: datetime | None = None
    ended_at: datetime | None = None


class Calling:
    def __init__(self, chat: Messaging, hub: Realtime, settings: Settings) -> None:
        self.chat, self.hub, self.settings = chat, hub, settings
        self.calls = chat.db.calls
        self.lock = asyncio.Lock()

    def summary(self, row: Document, viewer: str, people: dict[str, Person]) -> CallSummary:
        peer = row["recipient_id"] if row["caller_id"] == viewer else row["caller_id"]
        return CallSummary(id=row["_id"], peer=people.get(peer), **row)

    async def people(self, identities: list[str]) -> dict[str, Person]:
        return {row["_id"]: self.chat.person(row) async for row in self.chat.db.users.find({"_id": {"$in": identities}}, PEOPLE_FIELDS)}

    async def notify(self, row: Document) -> None:
        people = await self.people(row["participants"])
        for identity in row["participants"]:
            self.hub.publish({identity}, {"type": "call.update", "call": self.summary(row, identity, people).model_dump(mode="json")})

    async def start(self, viewer: str, intent: CallStart) -> CallSummary:
        chat = await self.chat.require_chat(viewer, intent.conversation_id)
        if chat.get("group"):
            raise HTTPException(422, "Calls are available in one-to-one chats.")
        peer = self.chat.other_member(chat, viewer)
        await self.chat.existing_person(viewer, peer)
        if not self.hub.online(viewer):
            raise HTTPException(409, "Connect to messaging before placing a call.")
        now = now_utc()
        async with self.lock:
            busy = await self.calls.find_one({
                "participants": {"$in": [viewer, peer]}, "status": {"$in": list(ACTIVE)}, "expires_at": {"$gt": now},
            }, {"_id": 1})
            if busy:
                raise HTTPException(409, "One of you is already in a call.")
            online = self.hub.online(peer)
            row = {
                "_id": uuid4().hex, "participants": [viewer, peer], "conversation_id": intent.conversation_id,
                "caller_id": viewer, "recipient_id": peer, "kind": intent.kind,
                "status": "ringing" if online else "missed", "created_at": now,
                "expires_at": now + timedelta(seconds=45), "ended_at": None if online else now,
            }
            await self.calls.insert_one(row)
        await self.notify(row)
        return self.summary(row, viewer, await self.people([peer]))

    async def transition(self, viewer: str, identity: str, action: str) -> CallSummary:
        now = now_utc()
        row = await self.calls.find_one({"_id": identity, "participants": viewer})
        if not row:
            raise HTTPException(404, "Call unavailable.")
        status = row["status"]
        if action in ("accept", "decline"):
            if status != "ringing" or row["recipient_id"] != viewer or row["expires_at"] <= now:
                raise HTTPException(409, "This call is no longer ringing.")
            changes = ({"status": "accepted", "accepted_at": now, "expires_at": now + timedelta(hours=4)}
                       if action == "accept" else {"status": "declined", "ended_at": now})
        elif status in ACTIVE:
            changes = {"status": "ended" if status == "accepted" else "cancelled", "ended_at": now}
        else:
            return self.summary(row, viewer, await self.people(row["participants"]))
        updated = await self.calls.find_one_and_update(
            {"_id": identity, "status": status, "participants": viewer}, {"$set": changes}, return_document=ReturnDocument.AFTER,
        )
        if not updated:
            raise HTTPException(409, "The call status just changed.")
        await self.notify(updated)
        return self.summary(updated, viewer, await self.people(updated["participants"]))

    async def signal(self, viewer: str, event: Document) -> None:
        try:
            form = CallSignal.model_validate(event)
        except ValidationError:
            raise HTTPException(422, "Invalid call signal.") from None
        row = await self.calls.find_one({
            "_id": form.call_id, "participants": viewer, "status": "accepted", "expires_at": {"$gt": now_utc()},
        })
        if not row:
            raise HTTPException(404, "This call is no longer active.")
        if form.description:
            expected = "offer" if row["caller_id"] == viewer else "answer"
            if form.description.type != expected:
                raise HTTPException(422, "Unexpected call description.")
        self.hub.publish(set(row["participants"]) - {viewer}, form.model_dump(mode="json", exclude_none=True))

    async def disconnect(self, viewer: str) -> None:
        async for row in self.calls.find({"participants": viewer, "status": "accepted"}).limit(5):
            if self.hub.online(viewer):
                return
            await self.transition(viewer, row["_id"], "end")

    async def expire(self) -> None:
        while True:
            try:
                async for row in self.calls.find({"status": {"$in": list(ACTIVE)}, "expires_at": {"$lte": now_utc()}}).limit(30):
                    updated = await self.calls.find_one_and_update(
                        {"_id": row["_id"], "status": row["status"]}, {"$set": {
                            "status": "missed" if row["status"] == "ringing" else "ended", "ended_at": now_utc(),
                        }}, return_document=ReturnDocument.AFTER,
                    )
                    if updated:
                        await self.notify(updated)
            except PyMongoError:
                pass
            await asyncio.sleep(3)


@router.get("")
async def history(request: Request, user: CurrentUser) -> list[CallSummary]:
    calling: Calling = request.app.state.calling
    rows = await calling.calls.find({"participants": user["_id"]}).sort("created_at", -1).limit(100).to_list()
    ids = list({identity for row in rows for identity in row["participants"]})
    people = await calling.people(ids)
    return [calling.summary(row, user["_id"], people) for row in rows]


@router.get("/ice")
async def ice(request: Request, user: CurrentUser) -> list[dict[str, str]]:
    settings: Settings = request.app.state.calling.settings
    servers = [{"urls": settings.stun_url}] if settings.stun_url else []
    if settings.turn_url and settings.turn_username and settings.turn_credential:
        servers.append({"urls": settings.turn_url, "username": settings.turn_username,
                        "credential": settings.turn_credential.get_secret_value()})
    return servers


@router.post("", status_code=201)
async def start(intent: CallStart, request: Request, user: CurrentUser, accounts: AccountService) -> CallSummary:
    await throttle(request, accounts, "call-start", 20, user["_id"])
    return await request.app.state.calling.start(user["_id"], intent)


@router.patch("/{identity}")
async def transition(identity: ConversationId, intent: CallAction, request: Request, user: CurrentUser) -> CallSummary:
    return await request.app.state.calling.transition(user["_id"], identity, intent.action)
