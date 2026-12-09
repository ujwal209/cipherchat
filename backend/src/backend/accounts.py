import hmac
from datetime import timedelta
from secrets import randbelow, token_urlsafe
from uuid import uuid4

from fastapi import HTTPException, Response
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from .database import Document
from .mail import AccountMailer
from .repositories import AccountRepository
from .schemas import AccountProfile, Login, ProfileUpdate, Registration
from .security import REFRESH_LIFETIME, Claims, Security, digest_token, now_utc, unauthorized

OTP_LIFETIME = timedelta(minutes=10)
OTP_RESEND_DELAY = timedelta(minutes=1)


def account_profile(user: Document) -> AccountProfile:
    return AccountProfile(
        id=user["_id"], name=user["name"], username=user["username"], email=user["email"],
        email_verified=user["email_verified"], bio=user["bio"], date_of_birth=user["date_of_birth"],
        avatar_url=user.get("avatar_url"),
        created_at=user["created_at"],
    )


class Accounts:
    def __init__(self, repository: AccountRepository, security: Security, mail: AccountMailer) -> None:
        self.repo = repository
        self.security = security
        self.mail = mail

    async def register(self, registration: Registration) -> bool:
        data = registration.model_dump(exclude={"password", "date_of_birth"})
        birth_date = registration.date_of_birth
        verification_required = self.security.settings.mail_enabled
        try:
            await self.repo.users.insert_one({
                **data, "_id": uuid4().hex, "email": registration.email.casefold(),
                "email_verified": False, "verification_required": verification_required,
                "credential_version": uuid4().hex, "password_hash": await self.security.hash_password(registration.password),
                "date_of_birth": birth_date.isoformat() if birth_date else None, "bio": "", "created_at": now_utc(),
            })
        except DuplicateKeyError:
            raise HTTPException(409, "This email address or username is already in use.") from None
        return verification_required

    async def login(self, credentials: Login, response: Response) -> AccountProfile:
        user = await self.repo.users.find_one({"email": credentials.email.casefold()})
        valid = await self.security.verify_password(credentials.password, user.get("password_hash") if user else None)
        if not valid or user is None:
            raise HTTPException(401, "Email or password is incorrect.")
        if user.get("verification_required") and not user["email_verified"]:
            raise HTTPException(403, "Verify your email before signing in.")
        claims = Claims(user["_id"], uuid4().hex, token_urlsafe())
        expires_at = now_utc() + REFRESH_LIFETIME
        await self.repo.sessions.insert_one({
            "_id": claims.session_id, "user_id": claims.user_id, "refresh_digest": digest_token(claims.token_id),
            "expires_at": expires_at, "credential_version": user["credential_version"],
        })
        self.security.issue_cookies(response, claims, expires_at)
        return account_profile(user)

    async def refresh(self, token: str | None, response: Response) -> AccountProfile:
        claims = self.security.read_token(token, "refresh")
        found = await self.repo.session_user(claims)
        if not found:
            raise unauthorized()
        session, user = found
        new_token = token_urlsafe()
        if not await self.repo.rotate(claims, new_token):
            raise unauthorized()
        self.security.issue_cookies(response, Claims(claims.user_id, claims.session_id, new_token), session["expires_at"])
        return account_profile(user)

    async def logout(self, access_token: str | None, refresh_token: str | None, response: Response) -> None:
        for token, kind in ((access_token, "access"), (refresh_token, "refresh")):
            try:
                claims = self.security.read_token(token, kind)
            except HTTPException:
                continue
            query = self.repo.active_session(claims)
            if kind == "refresh":
                query["refresh_digest"] = digest_token(claims.token_id)
            await self.repo.sessions.delete_one(query)
        self.security.clear_cookies(response)

    async def get_user(self, token: str | None) -> Document:
        claims = self.security.read_token(token, "access")
        found = await self.repo.session_user(claims)
        if not found:
            raise unauthorized()
        return found[1]

    async def update_profile(self, user: Document, form: ProfileUpdate) -> AccountProfile:
        values = form.model_dump(mode="json")
        try:
            updated = await self.repo.users.find_one_and_update(
                {"_id": user["_id"], "credential_version": user["credential_version"]},
                {"$set": values}, return_document=ReturnDocument.AFTER,
            )
        except DuplicateKeyError:
            raise HTTPException(409, "This username is already in use.") from None
        if not updated:
            raise unauthorized()
        return account_profile(updated)

    async def delete_account(self, user: Document, password: str, response: Response) -> str | None:
        if not await self.security.verify_password(password, user["password_hash"]):
            raise HTTPException(400, "Password is incorrect.")
        deleted = await self.repo.users.find_one_and_delete(
            {"_id": user["_id"], "credential_version": user["credential_version"]}, projection={"avatar_asset": 1},
        )
        if not deleted:
            raise unauthorized()
        # Access checks require the user record, so deletion immediately blocks every session.
        self.security.clear_cookies(response)
        return deleted.get("avatar_asset")

    def otp_digest(self, challenge: str, code: str) -> str:
        key = self.security.settings.jwt_secret.get_secret_value().encode()
        return hmac.digest(key, f"verify-email:{challenge}:{code}".encode(), "sha256").hex()

    async def send_verification_code(self, address: str) -> bool:
        if not self.security.settings.mail_enabled:
            return False
        issued_at = now_utc()
        code = f"{randbelow(1_000_000):06d}"
        challenge = token_urlsafe(24)
        result = await self.repo.users.update_one({
            "email": address.casefold(), "email_verified": False,
            "$or": [{"otp.resend_after": {"$lte": issued_at}}, {"otp.resend_after": {"$exists": False}}],
        }, {"$set": {"otp": {
            "challenge": challenge, "digest": self.otp_digest(challenge, code), "attempts": 5,
            "expires_at": issued_at + OTP_LIFETIME, "resend_after": issued_at + OTP_RESEND_DELAY,
        }}, "$unset": {"email_verification": ""}})
        if not result.modified_count:
            return False
        sent = await self.mail.send(
            address, "Your CipherChat verification code",
            f"Your CipherChat code is {code}. It expires in 10 minutes. Do not share it with anyone.",
        )
        if not sent:
            await self.repo.users.update_one(
                {"email": address.casefold(), "otp.challenge": challenge}, {"$unset": {"otp": ""}},
            )
        return sent

    async def verify_code(self, address: str, code: str) -> bool:
        # Decrement before comparison so simultaneous guesses share the same attempt budget.
        user = await self.repo.users.find_one_and_update({
            "email": address.casefold(), "email_verified": False,
            "otp.expires_at": {"$gt": now_utc()}, "otp.attempts": {"$gt": 0},
        }, {"$inc": {"otp.attempts": -1}}, projection={"otp": 1})
        if not user:
            return False
        challenge = user["otp"]["challenge"]
        if not hmac.compare_digest(user["otp"]["digest"], self.otp_digest(challenge, code)):
            return False
        result = await self.repo.users.update_one({
            "_id": user["_id"], "email_verified": False, "otp.challenge": challenge,
            "otp.expires_at": {"$gt": now_utc()},
        }, {"$set": {"email_verified": True}, "$unset": {"otp": ""}})
        return result.modified_count == 1

    async def send_password_reset(self, address: str) -> None:
        settings = self.security.settings
        if not settings.mail_enabled:
            return
        token = token_urlsafe(32)
        result = await self.repo.users.update_one({"email": address.casefold()}, {
            "$set": {"password_reset": {"digest": digest_token(token), "expires_at": now_utc() + timedelta(minutes=30)}},
        })
        if result.matched_count:
            # Fragments stay client-side until the form explicitly posts the token.
            link = f"{settings.frontend_origin}/reset-password#token={token}"
            await self.mail.send(address, "Reset your CipherChat password", f"Reset your password using this one-time link:\n\n{link}")
