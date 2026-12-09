from functools import lru_cache
from ipaddress import IPv4Address

from pydantic import AnyHttpUrl, Field, SecretStr, ValidationError, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

PRODUCTION_RENDER_HOST = "cipherchat-qkjh.onrender.com"
PRODUCTION_FRONTEND_ORIGIN = "https://cipherchat-rosy-three.vercel.app"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", env_ignore_empty=True,
        extra="ignore", hide_input_in_errors=True,
    )

    mongodb_uri: SecretStr
    db_name: str
    jwt_secret: SecretStr
    frontend_url: AnyHttpUrl = AnyHttpUrl("http://localhost:3000")
    cookie_secure: bool = False
    render_external_hostname: str = ""
    mail_relay_url: AnyHttpUrl | None = None
    mail_relay_key: SecretStr | None = None
    cloudinary_cloud_name: str | None = None
    cloudinary_api_key: SecretStr | None = None
    cloudinary_api_secret: SecretStr | None = None
    stun_url: str = "stun:stun.l.google.com:19302"
    turn_url: str | None = None
    turn_username: str | None = None
    turn_credential: SecretStr | None = None
    tcp_host: IPv4Address = IPv4Address("127.0.0.1")
    tcp_port: int = Field(default=0, ge=0, le=65535)

    @field_validator("tcp_host")
    @classmethod
    def local_tcp_only(cls, host: IPv4Address) -> IPv4Address:
        if not host.is_loopback:
            raise ValueError("TCP_HOST must be a loopback IPv4 address")
        return host

    @field_validator("jwt_secret")
    @classmethod
    def check_signing_key(cls, secret: SecretStr) -> SecretStr:
        if len(secret.get_secret_value().encode()) < 32:
            raise ValueError("JWT_SECRET must be at least 32 bytes")
        return secret

    @model_validator(mode="after")
    def check_origins(self) -> "Settings":
        if self.frontend_url.path not in (None, "/") or any(
            (self.frontend_url.query, self.frontend_url.fragment, self.frontend_url.username)
        ):
            raise ValueError("FRONTEND_URL must be an HTTP(S) origin")
        if self.accepts_frontend_rewrites:
            self.cookie_secure = True
            if self.frontend_url.scheme == "http":
                self.frontend_url = AnyHttpUrl(PRODUCTION_FRONTEND_ORIGIN)
        if self.frontend_url.scheme == "https" and not self.cookie_secure:
            raise ValueError("COOKIE_SECURE must be true for an HTTPS frontend")
        return self

    @property
    def frontend_origin(self) -> str:
        return str(self.frontend_url).rstrip("/")

    @property
    def accepts_frontend_rewrites(self) -> bool:
        return self.render_external_hostname == PRODUCTION_RENDER_HOST

    @property
    def allowed_frontend_origins(self) -> list[str]:
        if self.accepts_frontend_rewrites:
            return list(dict.fromkeys((self.frontend_origin, PRODUCTION_FRONTEND_ORIGIN)))
        return [self.frontend_origin]

    @property
    def mail_enabled(self) -> bool:
        return self.mail_relay_url is not None and self.mail_relay_key is not None

    @property
    def media_enabled(self) -> bool:
        return bool(self.cloudinary_cloud_name and self.cloudinary_api_key and self.cloudinary_api_secret)


@lru_cache
def load_settings() -> Settings:
    try:
        return Settings()
    except ValidationError as exc:
        fields = ", ".join(str(error["loc"][0]).upper() for error in exc.errors() if error["loc"])
        raise RuntimeError(f"Invalid backend configuration ({fields or 'check FRONTEND_URL and COOKIE_SECURE'}).") from None
