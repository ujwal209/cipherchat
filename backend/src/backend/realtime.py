import asyncio
from collections import defaultdict
from dataclasses import dataclass, field
from secrets import token_urlsafe
from time import monotonic

from fastapi import HTTPException, WebSocket

from .database import Document

SOCKET_PROTOCOL = "cipherchat.v1"
SOCKET_TICKET_PREFIX = "ticket."


class SocketTickets:
    def __init__(self) -> None:
        self.pending: dict[str, tuple[float, str]] = {}

    def issue(self, access_token: str) -> str:
        now = monotonic()
        while self.pending:
            oldest = next(iter(self.pending))
            if self.pending[oldest][0] > now:
                break
            del self.pending[oldest]
        if len(self.pending) >= 1024:
            raise HTTPException(503, "Too many connections are starting. Try again shortly.")
        ticket = token_urlsafe(32)
        self.pending[ticket] = (now + 30, access_token)
        return ticket

    def consume(self, ticket: str) -> str | None:
        issued = self.pending.pop(ticket, None)
        if issued and issued[0] > monotonic():
            return issued[1]
        return None


@dataclass(eq=False, slots=True)
class Subscriber:
    socket: WebSocket
    user_id: str
    queue: asyncio.Queue[Document] = field(default_factory=lambda: asyncio.Queue(maxsize=128))
    overflow: asyncio.Event = field(default_factory=asyncio.Event)


class Realtime:
    def __init__(self) -> None:
        self.subscribers: dict[str, set[Subscriber]] = defaultdict(set)

    def online(self, user_id: str) -> bool:
        return bool(self.subscribers.get(user_id))

    def add(self, subscriber: Subscriber) -> None:
        self.subscribers[subscriber.user_id].add(subscriber)

    def remove(self, subscriber: Subscriber) -> None:
        clients = self.subscribers[subscriber.user_id]
        clients.discard(subscriber)
        if not clients:
            del self.subscribers[subscriber.user_id]

    def send(self, subscriber: Subscriber, event: Document) -> None:
        try:
            subscriber.queue.put_nowait(event)
        except asyncio.QueueFull:
            # Reconnecting loads missed data from MongoDB. A slow tab cannot grow memory
            # or block the rest of the connected recipients.
            subscriber.overflow.set()

    def publish(self, users: set[str], event: Document) -> None:
        for user_id in users:
            for subscriber in self.subscribers.get(user_id, ()):
                self.send(subscriber, event)
