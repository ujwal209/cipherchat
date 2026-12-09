from collections import OrderedDict, deque
from datetime import datetime
from time import monotonic
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Request
from pydantic import BaseModel

from .routes import CurrentUser
from .security import now_utc

router = APIRouter(prefix="/api/network", tags=["Network monitoring"])
Direction = Literal["system", "incoming", "outgoing"]
Level = Literal["info", "warning"]
ACCOUNT_LIMIT = 128
EVENT_LIMIT = 200


class SocketLog(BaseModel):
    id: int
    at: datetime
    socket: str
    direction: Direction
    event: str
    level: Level = "info"
    bytes: int | None = None
    code: int | None = None
    elapsed_ms: float | None = None


class SocketConnection(BaseModel):
    id: str
    opened_at: datetime
    uptime_ms: int


class SocketSnapshot(BaseModel):
    connections: list[SocketConnection]
    gateway_open: int
    gateway_accepted: int
    gateway_rejected: int
    incoming_frames: int
    outgoing_frames: int
    incoming_bytes: int
    outgoing_bytes: int
    server_started_at: datetime
    events: list[SocketLog]


class SocketMonitor:
    """Bounded, per-account log of application frames without message bodies or credentials."""

    def __init__(self) -> None:
        self.started_at = now_utc()
        self.active: dict[str, tuple[str, datetime, float]] = {}
        self.recent: OrderedDict[str, deque[SocketLog]] = OrderedDict()
        self.sequence = 0
        self.accepted = self.rejected = 0
        self.frames = {"incoming": 0, "outgoing": 0}
        self.bytes = {"incoming": 0, "outgoing": 0}

    def opened(self, viewer: str) -> str:
        identity = uuid4().hex[:12]
        self.active[identity] = (viewer, now_utc(), monotonic())
        self.accepted += 1
        self.record(identity, "connection.open")
        return identity

    def record(
        self, identity: str, event: str, direction: Direction = "system",
        *, size: int | None = None, code: int | None = None, level: Level = "info", elapsed_ms: float | None = None,
    ) -> None:
        owner = self.active[identity][0]
        if direction != "system":
            self.frames[direction] += 1
            self.bytes[direction] += size or 0
        self.sequence += 1
        events = self.recent.setdefault(owner, deque(maxlen=EVENT_LIMIT))
        self.recent.move_to_end(owner)
        events.append(SocketLog(
            id=self.sequence, at=now_utc(), socket=identity, direction=direction,
            event=event, level=level, bytes=size, code=code, elapsed_ms=elapsed_ms,
        ))
        if len(self.recent) > ACCOUNT_LIMIT:
            self.recent.popitem(last=False)

    def closed(self, identity: str, code: int, event: str) -> None:
        _, _, started = self.active[identity]
        self.record(identity, event, code=code, level="info" if code in (1000, 1001) else "warning",
                    elapsed_ms=round((monotonic() - started) * 1000, 1))
        del self.active[identity]

    def snapshot(self, viewer: str) -> SocketSnapshot:
        now = monotonic()
        return SocketSnapshot(
            connections=[SocketConnection(id=identity, opened_at=opened, uptime_ms=int((now - started) * 1000))
                         for identity, (owner, opened, started) in self.active.items() if owner == viewer],
            gateway_open=len(self.active), gateway_accepted=self.accepted, gateway_rejected=self.rejected,
            incoming_frames=self.frames["incoming"], outgoing_frames=self.frames["outgoing"],
            incoming_bytes=self.bytes["incoming"], outgoing_bytes=self.bytes["outgoing"],
            server_started_at=self.started_at, events=list(reversed(self.recent.get(viewer, ()))),
        )


@router.get("/websocket")
async def socket_snapshot(request: Request, user: CurrentUser) -> SocketSnapshot:
    return request.app.state.socket_monitor.snapshot(user["_id"])
