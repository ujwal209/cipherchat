from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response, status

from .accounts import Accounts, account_profile
from .database import Document
from .schemas import (
    AccountProfile, AuthOptions, ConfirmPassword, EmailRequest, Login, ProfileUpdate,
    Registration, RegistrationResult, ResetPassword, VerifyEmail,
)
from .security import ACCESS_COOKIE, REFRESH_COOKIE

router = APIRouter(prefix="/api")


def accounts_for(request: Request) -> Accounts:
    return request.app.state.accounts


AccountService = Annotated[Accounts, Depends(accounts_for)]


async def authenticated_user(request: Request, service: AccountService) -> Document:
    return await service.get_user(request.cookies.get(ACCESS_COOKIE))


CurrentUser = Annotated[Document, Depends(authenticated_user)]


async def throttle(request: Request, service: Accounts, action: str, limit: int, identity: str = "") -> None:
    address = request.client.host if request.client else "unknown"
    repo = service.repo
    allowed = await repo.consume_rate_limit(f"{action}:ip:{address}", limit, 60)
    if allowed and identity:
        allowed = await repo.consume_rate_limit(f"{action}:account:{identity.casefold()}", max(2, limit // 2), 60)
    if not allowed:
        raise HTTPException(429, "Too many attempts. Try again in a minute.", headers={"Retry-After": "60"})


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/auth/options", tags=["Authentication"])
async def options(service: AccountService) -> AuthOptions:
    return AuthOptions(email_available=service.security.settings.mail_enabled)


@router.post("/auth/register", tags=["Authentication"], status_code=status.HTTP_201_CREATED)
async def register(form: Registration, request: Request, service: AccountService) -> RegistrationResult:
    await throttle(request, service, "register", 6)
    required = await service.register(form)
    sent = await service.send_verification_code(form.email) if required else False
    return RegistrationResult(email_verification_required=required, code_sent=sent)


@router.post("/auth/login", tags=["Authentication"])
async def login(form: Login, request: Request, response: Response, service: AccountService) -> AccountProfile:
    await throttle(request, service, "login", 12, form.email)
    return await service.login(form, response)


@router.post("/auth/refresh", tags=["Authentication"])
async def refresh(request: Request, response: Response, service: AccountService) -> AccountProfile:
    return await service.refresh(request.cookies.get(REFRESH_COOKIE), response)


@router.post("/auth/logout", tags=["Authentication"], status_code=status.HTTP_204_NO_CONTENT)
async def logout(request: Request, response: Response, service: AccountService) -> None:
    await service.logout(request.cookies.get(ACCESS_COOKIE), request.cookies.get(REFRESH_COOKIE), response)


@router.post("/auth/resend-verification", tags=["Authentication"], status_code=status.HTTP_202_ACCEPTED)
async def resend_verification(form: EmailRequest, request: Request, tasks: BackgroundTasks, service: AccountService) -> None:
    if not service.security.settings.mail_enabled:
        raise HTTPException(503, "Account email is unavailable.")
    await throttle(request, service, "verify-resend", 8, form.email)
    tasks.add_task(service.send_verification_code, form.email)


@router.post("/auth/forgot-password", tags=["Authentication"], status_code=status.HTTP_202_ACCEPTED)
async def forgot_password(form: EmailRequest, request: Request, tasks: BackgroundTasks, service: AccountService) -> None:
    if not service.security.settings.mail_enabled:
        raise HTTPException(503, "Account email is unavailable.")
    await throttle(request, service, "reset", 8, form.email)
    tasks.add_task(service.send_password_reset, form.email)


@router.post("/auth/reset-password", tags=["Authentication"], status_code=status.HTTP_204_NO_CONTENT)
async def reset_password(form: ResetPassword, request: Request, response: Response, service: AccountService) -> None:
    await throttle(request, service, "reset-confirm", 8)
    password_hash = await service.security.hash_password(form.password)
    if not await service.repo.redeem_reset(form.token, password_hash):
        raise HTTPException(400, "The reset link is invalid or expired.")
    service.security.clear_cookies(response)


@router.post("/auth/verify-email", tags=["Authentication"], status_code=status.HTTP_204_NO_CONTENT)
async def verify_email(form: VerifyEmail, request: Request, service: AccountService) -> None:
    await throttle(request, service, "verify-confirm", 20, form.email)
    if not await service.verify_code(form.email, form.code):
        raise HTTPException(400, "That code is incorrect or expired. You can request a new code.")


@router.get("/profile", tags=["Profile"])
async def profile(user: CurrentUser) -> AccountProfile:
    return account_profile(user)


@router.patch("/profile", tags=["Profile"])
async def update_profile(form: ProfileUpdate, user: CurrentUser, service: AccountService) -> AccountProfile:
    return await service.update_profile(user, form)


@router.delete("/profile", tags=["Profile"], status_code=status.HTTP_204_NO_CONTENT)
async def delete_profile(
    form: ConfirmPassword, request: Request, response: Response, tasks: BackgroundTasks,
    user: CurrentUser, service: AccountService,
) -> None:
    await throttle(request, service, "delete-account", 5, user["_id"])
    if photo := await service.delete_account(user, form.password, response):
        tasks.add_task(request.app.state.media.discard_photo, photo)
