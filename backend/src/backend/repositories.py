from datetime import timedelta
from uuid import uuid4

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from .database import Database, Document
from .security import Claims, digest_token, now_utc


class AccountRepository:
    def __init__(self, db: Database) -> None:
        self.users = db.users
        self.sessions = db.sessions
        self.limits = db.auth_rate_limits

    def active_session(self, claims: Claims) -> Document:
        return {"_id": claims.session_id, "user_id": claims.user_id, "expires_at": {"$gt": now_utc()}}

    async def session_user(self, claims: Claims) -> tuple[Document, Document] | None:
        session = await self.sessions.find_one(self.active_session(claims))
        if not session:
            return None
        user = await self.users.find_one({"_id": claims.user_id, "credential_version": session["credential_version"]})
        return (session, user) if user else None

    async def rotate(self, claims: Claims, next_token: str) -> bool:
        # Matching the previous token in the write lets only one concurrent refresh succeed.
        result = await self.sessions.update_one(
            {**self.active_session(claims), "refresh_digest": digest_token(claims.token_id)},
            {"$set": {"refresh_digest": digest_token(next_token)}},
        )
        return result.modified_count == 1

    async def consume_rate_limit(self, key: str, limit: int, period: int) -> bool:
        now = now_utc()
        bucket = int(now.timestamp()) // period
        match = {"_id": f"{digest_token(key)}:{bucket}"}
        increment = {"$inc": {"requests": 1}, "$setOnInsert": {"expires_at": now + timedelta(seconds=period * 2)}}
        try:
            state = await self.limits.find_one_and_update(match, increment, upsert=True, return_document=ReturnDocument.AFTER)
        except DuplicateKeyError:
            state = await self.limits.find_one_and_update(match, increment, return_document=ReturnDocument.AFTER)
        return state is not None and state["requests"] <= limit

    async def redeem_reset(self, token: str, password_hash: str) -> bool:
        # Updating the credential version invalidates every earlier session in the same atomic write.
        result = await self.users.update_one(
            {"password_reset.digest": digest_token(token), "password_reset.expires_at": {"$gt": now_utc()}},
            {"$set": {"password_hash": password_hash, "credential_version": uuid4().hex},
             "$unset": {"password_reset": ""}},
        )
        return result.modified_count == 1
