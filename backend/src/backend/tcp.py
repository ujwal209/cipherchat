"""Private, persistent IPv4 transport between the browser gateway and message router."""
import asyncio
import json
import socket
import struct
import zlib
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass
from enum import IntEnum
from hmac import compare_digest
from secrets import token_urlsafe
from uuid import uuid4

from fastapi import HTTPException
from pydantic import ValidationError
from pymongo.errors import PyMongoError

from .database import Document

HEADER = struct.Struct("!BB16sQII")
VERSION = 1
MAX_PAYLOAD = 65_536


class Kind(IntEnum):
    HELLO = 1
    REQUEST = 2
    ACK = 3
    NACK = 4
    PING = 5


@dataclass(frozen=True, slots=True)
class Frame:
    kind: Kind
    identity: bytes
    sequence: int
    payload: Document

    async def write(self, writer: asyncio.StreamWriter) -> None:
        body = json.dumps(self.payload, ensure_ascii=False, separators=(",", ":")).encode()
        if not 0 < len(body) <= MAX_PAYLOAD:
            raise ValueError("Invalid frame size")
        writer.write(HEADER.pack(VERSION, self.kind, self.identity, self.sequence, len(body), zlib.crc32(body)) + body)
        await writer.drain()

    @classmethod
    async def read(cls, reader: asyncio.StreamReader) -> "Frame":
        # TCP supplies bytes, so exact reads consume one header and its declared payload
        # even when multiple frames share a segment or a frame spans several segments.
        raw = await reader.readexactly(HEADER.size)
        version, kind, identity, sequence, size, checksum = HEADER.unpack(raw)
        if version != VERSION or not 0 < size <= MAX_PAYLOAD:
            raise ValueError("Invalid frame header")
        body = await reader.readexactly(size)
        if zlib.crc32(body) != checksum:
            raise ValueError("Frame checksum mismatch")
        payload = json.loads(body)
        if not isinstance(payload, dict):
            raise ValueError("Invalid frame payload")
        return cls(Kind(kind), identity, sequence, payload)

    def response(self, kind: Kind, payload: Document) -> "Frame":
        return Frame(kind, self.identity, self.sequence, payload)


class TcpGateway:
    def __init__(self, host: str, port: int, secret: str) -> None:
        self.host, self.port, self.secret = host, port, secret
        self.reader: asyncio.StreamReader | None = None
        self.writer: asyncio.StreamWriter | None = None
        self.sequence = 0
        self.lock = asyncio.Lock()

    async def exchange(self, kind: Kind, payload: Document) -> Document:
        assert self.reader is not None and self.writer is not None
        self.sequence += 1
        frame = Frame(kind, uuid4().bytes, self.sequence, payload)
        await frame.write(self.writer)
        reply = await Frame.read(self.reader)
        if reply.sequence != frame.sequence or reply.identity != frame.identity or reply.kind not in (Kind.ACK, Kind.NACK):
            raise ValueError("Unmatched response")
        if reply.kind == Kind.NACK:
            raise HTTPException(reply.payload["status"], reply.payload["detail"])
        return reply.payload

    async def close(self) -> None:
        if self.writer:
            self.writer.close()
            with suppress(ConnectionError, TimeoutError):
                await asyncio.wait_for(self.writer.wait_closed(), 1)
        self.reader = self.writer = None

    async def request(self, payload: Document, kind: Kind = Kind.REQUEST) -> Document:
        # One reader owns this persistent stream. Serializing exchanges keeps responses
        # matched to the right browser request without sharing a read buffer across tasks.
        async with self.lock:
            for _ in range(2):
                try:
                    async with asyncio.timeout(10):
                        if not self.writer or self.writer.is_closing():
                            self.reader, self.writer = await asyncio.open_connection(self.host, self.port, family=socket.AF_INET)
                            self.sequence = 0
                            await self.exchange(Kind.HELLO, {"key": self.secret})
                        return await self.exchange(kind, payload)
                except (OSError, EOFError, ValueError):
                    # A message's client id is stable, so retrying after an ambiguous
                    # network failure cannot create another MongoDB message.
                    await self.close()
                except asyncio.CancelledError:
                    await self.close()
                    raise
            raise HTTPException(503, "The message connection is unavailable. Retry the message.")


@asynccontextmanager
async def tcp_engine(host: str, port: int, handle: Callable[[Document], Awaitable[Document]]):
    secret = token_urlsafe(32)
    connections: set[asyncio.StreamWriter] = set()
    tasks: set[asyncio.Task] = set()

    async def accept(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        task = asyncio.current_task()
        if task:
            tasks.add(task)
        connections.add(writer)
        try:
            hello = await asyncio.wait_for(Frame.read(reader), 5)
            key = hello.payload.get("key")
            if hello.kind != Kind.HELLO or not isinstance(key, str) or not compare_digest(key.encode(), secret.encode()):
                return
            await hello.response(Kind.ACK, {}).write(writer)
            sequence = hello.sequence
            while True:
                frame = await asyncio.wait_for(Frame.read(reader), 90)
                if frame.sequence <= sequence:
                    return
                sequence = frame.sequence
                try:
                    if frame.kind == Kind.PING:
                        response = {}
                    elif frame.kind == Kind.REQUEST:
                        response = await handle(frame.payload)
                    else:
                        return
                    reply = frame.response(Kind.ACK, response)
                except HTTPException as error:
                    reply = frame.response(Kind.NACK, {"status": error.status_code, "detail": error.detail})
                except ValidationError:
                    reply = frame.response(Kind.NACK, {"status": 422, "detail": "Invalid message."})
                except PyMongoError:
                    reply = frame.response(Kind.NACK, {"status": 503, "detail": "Message storage is temporarily unavailable."})
                await asyncio.wait_for(reply.write(writer), 5)
        except (OSError, EOFError, ValueError):
            pass
        finally:
            connections.discard(writer)
            writer.close()
            with suppress(ConnectionError, TimeoutError):
                await asyncio.wait_for(writer.wait_closed(), 1)
            if task:
                tasks.discard(task)

    server = await asyncio.start_server(accept, host, port, family=socket.AF_INET, backlog=32)
    bound_port = server.sockets[0].getsockname()[1]
    gateway = TcpGateway(host, bound_port, secret)

    async def heartbeat() -> None:
        while True:
            with suppress(HTTPException):
                await gateway.request({}, Kind.PING)
            await asyncio.sleep(30)

    keep_alive = asyncio.create_task(heartbeat())
    try:
        yield gateway
    finally:
        keep_alive.cancel()
        with suppress(asyncio.CancelledError):
            await keep_alive
        await gateway.close()
        server.close()
        await server.wait_closed()
        for writer in connections:
            writer.close()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
