import asyncio
import json
from collections import deque
from time import monotonic
from typing import Annotated
from uuid import UUID

import emoji as emoji_data
from fastapi import APIRouter, Depends, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from pymongo.errors import PyMongoError

from .chat_models import (
    ChatMessage, ClientReaction, ClientReceipt, ClientSend, ClientTyping, ConversationId, ConversationSummary, History,
    MessageId, Person, Preferences, ReactionInput, SendMessage, StarPreference, StartChat, UserId,
)
from .database import Document
from .messaging import Messaging
from .network import SocketMonitor
from .realtime import SOCKET_PROTOCOL, SOCKET_TICKET_PREFIX, Realtime, SocketTickets, Subscriber
from .routes import AccountService, CurrentUser, throttle
from .security import ACCESS_COOKIE, now_utc
from .tcp import TcpGateway

router = APIRouter(prefix="/api", tags=["Messaging"])


def messaging_for(request: Request) -> Messaging:
    return request.app.state.messaging


ChatService = Annotated[Messaging, Depends(messaging_for)]


async def route_tcp(chat: Messaging, payload: Document) -> Document:
    viewer = payload["viewer"]
    event = payload["event"]
    if event.get("type") == "message.send":
        form = ClientSend.model_validate(event)
        message, peers = await chat.send(viewer, form.conversation_id, form)
        return {"peers": peers, "event": {"type": "message", "message": message.model_dump(mode="json")}}
    if event.get("type") == "typing":
        form = ClientTyping.model_validate(event)
        thread = await chat.require_chat(viewer, form.conversation_id)
        chat.can_send(thread, viewer)
        return {"peers": [member for member in thread["members"] if member != viewer], "event": {
            "type": "typing", "conversation_id": form.conversation_id, "user_id": viewer, "active": form.active,
        }}
    if event.get("type") == "receipt":
        form = ClientReceipt.model_validate(event)
        peers, group = await chat.advance_receipt(viewer, form.conversation_id, form.message_id, form.status)
        return {"peers": peers, "event": {"user_id": viewer, "group": group, **form.model_dump(mode="json")}}
    if event.get("type") == "reaction":
        form = ClientReaction.model_validate(event)
        if form.emoji and not emoji_data.is_emoji(form.emoji):
            raise HTTPException(422, "Choose an emoji reaction.")
        reactions, peers = await chat.react(viewer, form.conversation_id, form.message_id, form.emoji)
        return {"peers": peers, "event": {
            "type": "reaction", "conversation_id": form.conversation_id, "message_id": form.message_id,
            "user_id": viewer, "emoji": form.emoji, "reactions": reactions,
        }}
    raise HTTPException(422, "Unknown chat event.")


async def route_event(gateway: TcpGateway, hub: Realtime, viewer: str, event: Document) -> Document:
    result = await gateway.request({"viewer": viewer, "event": event})
    notification: Document = result["event"]
    peers = set(result.get("peers", []))
    if notification["type"] == "message":
        hub.publish({viewer}, notification)
        # Starred status and recipient receipts are scoped to each receiving account.
        hub.publish(peers, {"type": "message", "message": {**notification["message"], "starred": False, "status": "sent"}})
    elif notification["type"] == "typing":
        hub.publish(peers, notification)
    elif peers or notification["type"] == "reaction":
        hub.publish({viewer, *peers}, notification)
    return notification


@router.get("/contacts")
async def contacts(
    request: Request, user: CurrentUser, chat: ChatService, accounts: AccountService,
    query: Annotated[str, Query(max_length=254)] = "",
) -> list[Person]:
    await throttle(request, accounts, "directory", 240, user["_id"])
    return await chat.list_people(user["_id"], query)


@router.put("/contacts/{peer}", status_code=204)
async def add_contact(peer: UserId, user: CurrentUser, chat: ChatService) -> None:
    await chat.save_contact(user["_id"], peer)


@router.delete("/contacts/{peer}", status_code=204)
async def remove_contact(peer: UserId, user: CurrentUser, chat: ChatService) -> None:
    await chat.db.contacts.delete_one({"owner_id": user["_id"], "contact_id": peer})


@router.get("/conversations")
async def conversations(user: CurrentUser, chat: ChatService) -> list[ConversationSummary]:
    return await chat.conversations(user["_id"])


@router.post("/conversations")
async def start_chat(
    form: StartChat, request: Request, user: CurrentUser, chat: ChatService, accounts: AccountService,
) -> ConversationSummary:
    await throttle(request, accounts, "open-chat", 40, user["_id"])
    return await chat.start(user["_id"], form.contact_id)


@router.get("/conversations/{chat_id}/messages")
async def history(
    chat_id: ConversationId, user: CurrentUser, chat: ChatService, before: Annotated[MessageId | None, Query()] = None,
) -> History:
    return await chat.history(user["_id"], chat_id, before)


@router.post("/conversations/{chat_id}/messages")
async def send_http(
    chat_id: ConversationId, form: SendMessage, request: Request, user: CurrentUser, accounts: AccountService,
) -> ChatMessage:
    await throttle(request, accounts, "message-fallback", 120, user["_id"])
    event = {"type": "message.send", "conversation_id": chat_id, **form.model_dump(mode="json")}
    notice = await route_event(request.app.state.tcp, request.app.state.realtime, user["_id"], event)
    return ChatMessage.model_validate(notice["message"])


@router.patch("/conversations/{chat_id}", status_code=204)
async def preferences(
    chat_id: ConversationId, form: Preferences, request: Request, user: CurrentUser, chat: ChatService,
) -> None:
    await chat.set_preferences(user["_id"], chat_id, form)
    request.app.state.realtime.publish({user["_id"]}, {"type": "refresh"})


@router.patch("/conversations/{chat_id}/messages/{message_id}", status_code=204)
async def star(
    chat_id: ConversationId, message_id: MessageId, form: StarPreference, user: CurrentUser, chat: ChatService,
) -> None:
    await chat.star(user["_id"], chat_id, message_id, form.starred)


@router.put("/conversations/{chat_id}/messages/{message_id}/reaction")
async def reaction(
    chat_id: ConversationId, message_id: MessageId, form: ReactionInput, request: Request, user: CurrentUser,
    accounts: AccountService,
) -> dict[str, str]:
    await throttle(request, accounts, "message-reaction", 180, user["_id"])
    notice = await route_event(request.app.state.tcp, request.app.state.realtime, user["_id"], {
        "type": "reaction", "conversation_id": chat_id, "message_id": message_id, "emoji": form.emoji,
    })
    return notice["reactions"]

@router.get("/messages/starred")
async def starred(user: CurrentUser, chat: ChatService) -> list[ChatMessage]:
    return await chat.starred(user["_id"])


async def presence(subscriber: Subscriber, chat: Messaging, hub: Realtime, online: bool) -> None:
    seen = now_utc()
    try:
        if not online:
            await chat.db.users.update_one({"_id": subscriber.user_id}, {"$set": {"last_seen": seen}})
        hub.publish(await chat.peers(subscriber.user_id), {
            "type": "presence", "user_id": subscriber.user_id, "online": hub.online(subscriber.user_id),
            "last_seen": None if hub.online(subscriber.user_id) else seen.isoformat(),
        })
    except PyMongoError:
        # Presence is ephemeral. The next successful refresh rebuilds the view.
        return


@router.post("/ws/ticket")
async def issue_socket_ticket(request: Request, accounts: AccountService) -> dict[str, str]:
    token = request.cookies.get(ACCESS_COOKIE, "")
    await accounts.get_user(token)
    tickets: SocketTickets = request.app.state.socket_tickets
    return {"ticket": tickets.issue(token)}


@router.websocket("/ws")
async def websocket_gateway(socket: WebSocket) -> None:
    state = socket.app.state
    accounts = state.accounts
    hub: Realtime = state.realtime
    chat: Messaging = state.messaging
    monitor: SocketMonitor = state.socket_monitor
    protocols = socket.scope["subprotocols"]
    uses_ticket = SOCKET_PROTOCOL in protocols
    settings = accounts.security.settings
    if socket.headers.get("origin") not in settings.allowed_frontend_origins and not (
        settings.accepts_frontend_rewrites and uses_ticket
    ):
        monitor.rejected += 1
        await socket.close(code=4403)
        return
    if uses_ticket:
        tickets: SocketTickets = state.socket_tickets
        ticket = next(
            (offer.removeprefix(SOCKET_TICKET_PREFIX) for offer in protocols if offer.startswith(SOCKET_TICKET_PREFIX)),
            "",
        )
        token = tickets.consume(ticket)
        await socket.accept(subprotocol=SOCKET_PROTOCOL)
    else:
        await socket.accept()
        token = socket.cookies.get(ACCESS_COOKIE)
    try:
        user = await accounts.get_user(token)
    except HTTPException:
        monitor.rejected += 1
        await socket.close(code=4401)
        return
    except PyMongoError:
        monitor.rejected += 1
        await socket.close(code=1013)
        return

    viewer = user["_id"]
    identity = monitor.opened(viewer)
    subscriber = Subscriber(socket, viewer)
    first = not hub.online(viewer)
    hub.add(subscriber)
    hub.send(subscriber, {"type": "ready"})
    attempts: deque[float] = deque()
    close_code, close_event = 1001, "connection.shutdown"

    async def end(code: int, event: str) -> None:
        nonlocal close_code, close_event
        if close_event != "connection.shutdown":
            return
        close_code, close_event = code, event
        try:
            await socket.close(code=code)
        except (RuntimeError, WebSocketDisconnect):
            pass

    async def incoming() -> None:
        while True:
            received = await socket.receive()
            if received["type"] == "websocket.disconnect":
                raise WebSocketDisconnect(received.get("code", 1005))
            raw = received.get("text")
            if raw is None:
                monitor.record(identity, "frame.binary", "incoming", size=len(received.get("bytes") or b""), level="warning")
                await end(1003, "connection.unsupported_frame")
                return
            size = len(raw.encode())
            current = monotonic()
            while attempts and attempts[0] <= current - 5:
                attempts.popleft()
            if size > 32_000:
                monitor.record(identity, "frame.oversized", "incoming", size=size, level="warning")
                await end(1009, "connection.frame_too_large")
                return
            if len(attempts) >= 35:
                monitor.record(identity, "frame.rate_limited", "incoming", size=size, level="warning")
                await end(1008, "connection.rate_limited")
                return
            attempts.append(current)
            payload = None
            kind = "frame.invalid"
            try:
                payload = json.loads(raw)
                if not isinstance(payload, dict) or payload.get("type") not in (
                    "message.send", "typing", "receipt", "call.signal", "monitor.ping",
                ):
                    raise ValueError()
                kind = payload["type"]
            except ValueError:
                monitor.record(identity, kind, "incoming", size=size, level="warning")
                hub.send(subscriber, {"type": "error", "detail": "Invalid chat event."})
                continue
            monitor.record(identity, kind, "incoming", size=size)
            try:
                await accounts.get_user(token)
                if kind == "monitor.ping":
                    request_id = payload.get("request_id")
                    if not isinstance(request_id, str) or len(request_id) != 36 or str(UUID(request_id, version=4)) != request_id:
                        raise ValueError()
                    hub.send(subscriber, {"type": "monitor.pong", "request_id": request_id})
                elif kind == "call.signal":
                    await state.calling.signal(viewer, payload)
                else:
                    await route_event(state.tcp, hub, viewer, payload)
                    if kind == "message.send":
                        monitor.record(identity, "router.ack", elapsed_ms=round((monotonic() - current) * 1000, 1))
            except ValueError:
                monitor.record(identity, "event.invalid", level="warning")
                hub.send(subscriber, {"type": "error", "detail": "Invalid chat event."})
            except HTTPException as exc:
                if exc.status_code == 401:
                    await end(4401, "connection.session_expired")
                    return
                monitor.record(identity, "event.rejected", level="warning", code=exc.status_code)
                client_id = payload.get("client_id") if isinstance(payload, dict) else None
                hub.send(subscriber, {"type": "error", "client_id": client_id, "detail": exc.detail})

    async def outgoing() -> None:
        while True:
            event = await subscriber.queue.get()
            try:
                await accounts.get_user(token)
            except HTTPException:
                await end(4401, "connection.session_expired")
                return
            frame = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
            await asyncio.wait_for(socket.send_text(frame), 10)
            monitor.record(identity, event["type"], "outgoing", size=len(frame.encode()))

    tasks = [asyncio.create_task(incoming()), asyncio.create_task(outgoing()), asyncio.create_task(subscriber.overflow.wait())]
    try:
        if first:
            await presence(subscriber, chat, hub, True)
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
        if subscriber.overflow.is_set():
            await end(1013, "connection.queue_full")
    except WebSocketDisconnect as error:
        if close_event == "connection.shutdown":
            close_code, close_event = error.code, "connection.close"
    except RuntimeError:
        if close_event == "connection.shutdown":
            close_code, close_event = 1006, "connection.interrupted"
    except TimeoutError:
        await end(1013, "connection.send_timeout")
    except PyMongoError:
        await end(1013, "connection.service_unavailable")
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        monitor.closed(identity, close_code, close_event)
        hub.remove(subscriber)
        if not hub.online(viewer):
            await presence(subscriber, chat, hub, False)
            try:
                await state.calling.disconnect(viewer)
            except (PyMongoError, HTTPException):
                pass
