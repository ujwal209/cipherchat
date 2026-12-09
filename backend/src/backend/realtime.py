import asyncio
from collections import defaultdict
from dataclasses import dataclass, field

from fastapi import WebSocket

from .database import Document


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
