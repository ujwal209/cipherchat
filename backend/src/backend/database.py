from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

from pymongo import AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import PyMongoError

from .config import Settings

Document = dict[str, Any]
Database = AsyncDatabase[Document]


@asynccontextmanager
async def connect_database(settings: Settings) -> AsyncIterator[Database]:
    """Create one connected client per application process."""
    try:
        client: AsyncMongoClient[Document] = AsyncMongoClient(
            settings.mongodb_uri.get_secret_value(), tz_aware=True, serverSelectionTimeoutMS=5_000,
        )
    except (PyMongoError, ValueError):
        raise RuntimeError("Invalid MongoDB client configuration.") from None

    try:
        database = client[settings.db_name]
        try:
            await client.admin.command("ping")
            await database.users.create_index("email", unique=True)
            await database.users.create_index("username", unique=True)
            await database.users.create_index("password_reset.digest", sparse=True)
            await database.sessions.create_index("expires_at", expireAfterSeconds=0)
            await database.sessions.create_index("user_id")
            await database.auth_rate_limits.create_index("expires_at", expireAfterSeconds=0)
            await database.contacts.create_index([("owner_id", 1), ("contact_id", 1)], unique=True)
            await database.contacts.create_index("contact_id")
            await database.conversations.create_index("direct_key", unique=True, sparse=True)
            await database.conversations.create_index([("members", 1), ("updated_at", -1)])
            await database.messages.create_index([("sender_id", 1), ("client_id", 1)], unique=True)
            await database.messages.create_index([("conversation_id", 1), ("_id", -1)])
            await database.messages.create_index([("conversation_id", 1), ("sender_id", 1), ("_id", 1)])
            await database.messages.create_index([("stars", 1), ("_id", -1)], sparse=True)
            await database.messages.create_index([("conversation_id", 1), ("attachment.id", 1)], sparse=True)
            await database.conversations.create_index("invite.digest", sparse=True)
            await database.stories.create_index("expires_at", expireAfterSeconds=0)
            await database.stories.create_index([("owner_id", 1), ("created_at", 1)])
            await database.story_views.create_index("expires_at", expireAfterSeconds=0)
            await database.story_views.create_index([("story_id", 1), ("viewed_at", -1)])
            await database.story_views.create_index("viewer_id")
            await database.story_assets.create_index("expires_at")
            await database.calls.create_index([("participants", 1), ("created_at", -1)])
            await database.calls.create_index([("status", 1), ("expires_at", 1)])
        except PyMongoError as error:
            code = getattr(error, "code", None)
            error_name = type(error).__name__ + (f" {code}" if isinstance(code, int) else "")
            raise RuntimeError(f"Could not initialize MongoDB ({error_name}). Check Atlas connectivity and index permissions.") from None
        yield database
    finally:
        await client.close()
