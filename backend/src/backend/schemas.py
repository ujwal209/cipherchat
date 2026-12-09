from datetime import date, datetime, timezone
from typing import Annotated

from pydantic import BaseModel, ConfigDict, EmailStr, StringConstraints, field_validator

DisplayName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=60)]
Username = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r"^[a-zA-Z0-9_]{3,24}$")]
NewPassword = Annotated[str, StringConstraints(min_length=8, max_length=128)]
CurrentPassword = Annotated[str, StringConstraints(min_length=1, max_length=128)]
ActionToken = Annotated[str, StringConstraints(min_length=43, max_length=43, pattern=r"^[A-Za-z0-9_-]+$")]
Bio = Annotated[str, StringConstraints(strip_whitespace=True, max_length=160)]


class InputModel(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)


class BirthDateInput(InputModel):
    date_of_birth: date | None = None

    @field_validator("date_of_birth")
    @classmethod
    def valid_birth_date(cls, value: date | None) -> date | None:
        if value and (value.year < 1900 or value > datetime.now(timezone.utc).date()):
            raise ValueError("Enter a valid date of birth")
        return value


class Registration(BirthDateInput):
    name: DisplayName
    username: Username
    email: EmailStr
    password: NewPassword


class Login(InputModel):
    email: EmailStr
    password: CurrentPassword


class EmailRequest(InputModel):
    email: EmailStr


class VerifyEmail(EmailRequest):
    code: Annotated[str, StringConstraints(pattern=r"^[0-9]{6}$")]


class ResetPassword(InputModel):
    token: ActionToken
    password: NewPassword


class ConfirmPassword(InputModel):
    password: CurrentPassword


class ProfileUpdate(BirthDateInput):
    name: DisplayName
    username: Username
    bio: Bio


class AccountProfile(BaseModel):
    id: str
    name: str
    username: str
    email: EmailStr
    email_verified: bool
    bio: str
    avatar_url: str | None = None
    date_of_birth: date | None
    created_at: datetime


class RegistrationResult(BaseModel):
    email_verification_required: bool
    code_sent: bool = False


class AuthOptions(BaseModel):
    email_available: bool
