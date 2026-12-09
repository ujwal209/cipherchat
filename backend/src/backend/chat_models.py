from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, UUID4, model_validator

UserId = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]
ConversationId = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]
MessageId = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{24}$")]
MessageText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)]
AttachmentId = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]


class Person(BaseModel):
    id: str
    name: str
    username: str
    bio: str
    online: bool
    avatar_url: str | None = None
    last_seen: datetime | None = None
    saved: bool = False


class Attachment(BaseModel):
    id: str
    name: str
    kind: Literal["image", "video", "document"]
    mime_type: str
    size: int


class ChatMessage(BaseModel):
    id: str
    client_id: str
    conversation_id: str
    sender_id: str
    content: str
    attachment: Attachment | None = None
    sent_at: datetime
    status: Literal["sent", "delivered", "read"] = "sent"
    starred: bool = False
    sender_name: str | None = None
    system: bool = False
    reactions: dict[str, str] = Field(default_factory=dict)


class GroupInfo(BaseModel):
    name: str
    description: str = ""
    topic: str = ""
    owner_id: str
    admins: list[str] = Field(default_factory=list)
    admins_only: bool = False
    avatar_url: str | None = None
    banner_url: str | None = None
    member_count: int


class ConversationSummary(BaseModel):
    id: str
    peer: Person | None = None
    group: GroupInfo | None = None
    latest: ChatMessage | None = None
    unread_count: int
    archived: bool = False
    favorite: bool = False
    muted: bool = False
    pinned: bool = False


class History(BaseModel):
    messages: list[ChatMessage]
    next_cursor: str | None = None


class StartChat(BaseModel):
    contact_id: UserId


class SendMessage(BaseModel):
    client_id: UUID4
    content: MessageText = ""
    attachment_id: AttachmentId | None = None

    @model_validator(mode="after")
    def require_content(self) -> "SendMessage":
        if not self.content and not self.attachment_id:
            raise ValueError("Write a message or add an attachment.")
        return self


class AttachmentUpload(BaseModel):
    client_id: UUID4
    content: MessageText = ""


class ReadThrough(BaseModel):
    message_id: MessageId


class Preferences(BaseModel):
    archived: bool | None = None
    favorite: bool | None = None
    muted: bool | None = None
    pinned: bool | None = None
    unread: bool | None = None


class StarPreference(BaseModel):
    starred: bool


class ReactionInput(BaseModel):
    emoji: Annotated[str, StringConstraints(min_length=1, max_length=32)] | None = None


class ClientReaction(ReactionInput, ReadThrough):
    type: Literal["reaction"]
    conversation_id: ConversationId


class ClientSend(SendMessage):
    type: Literal["message.send"]
    conversation_id: ConversationId


class ClientTyping(BaseModel):
    type: Literal["typing"]
    conversation_id: ConversationId
    active: bool


class ClientReceipt(ReadThrough):
    type: Literal["receipt"]
    conversation_id: ConversationId
    status: Literal["delivered", "read"]
