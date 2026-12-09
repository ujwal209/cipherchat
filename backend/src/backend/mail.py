import logging

import httpx

from .config import Settings

logger = logging.getLogger(__name__)


class AccountMailer:
    def __init__(self, settings: Settings, http: httpx.AsyncClient) -> None:
        self.settings = settings
        self.http = http

    async def send(self, recipient: str, subject: str, message: str) -> bool:
        url, key = self.settings.mail_relay_url, self.settings.mail_relay_key
        if url is None or key is None:
            return False
        try:
            response = await self.http.post(
                str(url),
                headers={"Authorization": f"Bearer {key.get_secret_value()}"},
                json={"to": recipient, "subject": subject, "text": message},
            )
            response.raise_for_status()
            return True
        except httpx.HTTPError:
            # Keep relay addresses, recipient information and account tokens out of logs.
            logger.warning("CipherChat account email could not be delivered by the configured relay.")
            return False
