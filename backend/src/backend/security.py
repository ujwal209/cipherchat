from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from secrets import token_urlsafe
from typing import Literal

import jwt
from fastapi import HTTPException, Response
from pwdlib import PasswordHash
from starlette.concurrency import run_in_threadpool

from .config import Settings

ACCESS_COOKIE = "cipherchat_access"
REFRESH_COOKIE = "cipherchat_refresh"
REFRESH_PATH = "/api/auth"
ACCESS_LIFETIME = timedelta(minutes=15)
REFRESH_LIFETIME = timedelta(days=14)
ISSUER = "cipherchat"
TokenKind = Literal["access", "refresh"]


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def digest_token(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def unauthorized() -> HTTPException:
    return HTTPException(401, "Sign in to continue.")


@dataclass(frozen=True)
class Claims:
    user_id: str
    session_id: str
    token_id: str


class Security:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.passwords = PasswordHash.recommended()
        self.dummy_hash = self.passwords.hash(token_urlsafe())

    async def hash_password(self, password: str) -> str:
        return await run_in_threadpool(self.passwords.hash, password)

    async def verify_password(self, password: str, hashed: str | None) -> bool:
        return await run_in_threadpool(self.passwords.verify, password, hashed or self.dummy_hash)

    def read_token(self, token: str | None, kind: TokenKind) -> Claims:
        if not token:
            raise unauthorized()
        try:
            payload = jwt.decode(
                token, self.settings.jwt_secret.get_secret_value(), algorithms=["HS256"], issuer=ISSUER,
                options={"require": ["iss", "exp", "iat", "sub", "sid", "jti", "kind"]},
            )
            if payload["kind"] != kind or not all(isinstance(payload[key], str) for key in ("sub", "sid", "jti")):
                raise jwt.InvalidTokenError()
        except jwt.InvalidTokenError:
            raise unauthorized() from None
        return Claims(payload["sub"], payload["sid"], payload["jti"])

    def encode_token(self, claims: Claims, kind: TokenKind, expires: datetime) -> str:
        return jwt.encode({
            "iss": ISSUER, "sub": claims.user_id, "sid": claims.session_id,
            "jti": claims.token_id, "iat": now_utc(), "exp": expires, "kind": kind,
        }, self.settings.jwt_secret.get_secret_value(), algorithm="HS256")

    def issue_cookies(self, response: Response, claims: Claims, refresh_expires: datetime) -> None:
        issued_at = now_utc()
        access_expires = min(issued_at + ACCESS_LIFETIME, refresh_expires)
        options = {"httponly": True, "secure": self.settings.cookie_secure, "samesite": "strict"}
        access_claims = Claims(claims.user_id, claims.session_id, token_urlsafe())
        response.set_cookie(
            ACCESS_COOKIE, self.encode_token(access_claims, "access", access_expires),
            max_age=max(0, int((access_expires - issued_at).total_seconds())), **options,
        )
        response.set_cookie(
            REFRESH_COOKIE, self.encode_token(claims, "refresh", refresh_expires), path=REFRESH_PATH,
            max_age=max(0, int((refresh_expires - issued_at).total_seconds())), **options,
        )

    def clear_cookies(self, response: Response) -> None:
        response.delete_cookie(ACCESS_COOKIE, secure=self.settings.cookie_secure, httponly=True, samesite="strict")
        response.delete_cookie(REFRESH_COOKIE, path=REFRESH_PATH, secure=self.settings.cookie_secure, httponly=True, samesite="strict")
