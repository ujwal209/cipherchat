import asyncio
import logging
from contextlib import asynccontextmanager
from typing import AsyncIterator, Awaitable, Callable

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pymongo.errors import PyMongoError

from .accounts import Accounts
from .calling import Calling, router as call_router
from .chat_routes import route_tcp, router as chat_router
from .config import load_settings
from .database import Document, connect_database
from .groups import router as group_router
from .mail import AccountMailer
from .media import Media
from .media_routes import router as media_router
from .messaging import Messaging
from .network import SocketMonitor, router as network_router
from .realtime import Realtime, SocketTickets
from .repositories import AccountRepository
from .routes import router
from .security import Security
from .stories import purge_story_media, router as story_router
from .tcp import tcp_engine

logger = logging.getLogger(__name__)


def create_app() -> FastAPI:
    settings = load_settings()
    allowed_origins = settings.allowed_frontend_origins

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        async with connect_database(settings) as database, httpx.AsyncClient(timeout=8, follow_redirects=False) as http:
            application.state.accounts = Accounts(AccountRepository(database), Security(settings), AccountMailer(settings, http))
            application.state.media = Media(settings, database, http)
            application.state.realtime = hub = Realtime()
            application.state.socket_tickets = SocketTickets()
            application.state.socket_monitor = SocketMonitor()
            application.state.messaging = messaging = Messaging(database, hub.online)
            application.state.calling = calling = Calling(messaging, hub, settings)

            async def handle_tcp(payload: Document) -> Document:
                return await route_tcp(messaging, payload)

            async with tcp_engine(str(settings.tcp_host), settings.tcp_port, handle_tcp) as gateway:
                application.state.tcp = gateway
                tasks = [asyncio.create_task(purge_story_media(application.state.media)), asyncio.create_task(calling.expire())]
                try:
                    yield
                finally:
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)

    application = FastAPI(title="CipherChat API", version="0.2.0", lifespan=lifespan)

    @application.middleware("http")
    async def protect_browser_requests(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        is_api = request.url.path.startswith("/api/")
        origin = request.headers.get("origin")
        if is_api and request.method not in ("GET", "HEAD", "OPTIONS") and origin is not None:
            # Browsers set Fetch Metadata before the frontend's rewrite forwards the request.
            frontend_rewrite = settings.accepts_frontend_rewrites and request.headers.get("sec-fetch-site") == "same-origin"
            if origin not in allowed_origins and not frontend_rewrite:
                return JSONResponse(status_code=403, content={"detail": "Request origin is not allowed."})
        response = await call_next(request)
        if is_api:
            response.headers["Cache-Control"] = "no-store"
        return response

    @application.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, error: RequestValidationError) -> JSONResponse:
        # Default validation details can echo credentials included in the input body.
        issues = [{"field": str(issue["loc"][-1]), "message": issue["msg"]} for issue in error.errors()]
        return JSONResponse(status_code=422, content={"detail": "Check the information you entered.", "issues": issues})

    @application.exception_handler(PyMongoError)
    async def database_unavailable(request: Request, error: PyMongoError) -> JSONResponse:
        logger.warning("An API operation could not reach or update MongoDB.")
        return JSONResponse(status_code=503, content={"detail": "The account service is temporarily unavailable."})

    application.add_middleware(
        CORSMiddleware, allow_origins=allowed_origins, allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"], allow_headers=["Content-Type"],
    )
    application.include_router(router)
    application.include_router(chat_router)
    application.include_router(media_router)
    application.include_router(group_router)
    application.include_router(story_router)
    application.include_router(call_router)
    application.include_router(network_router)
    return application


app = create_app()
