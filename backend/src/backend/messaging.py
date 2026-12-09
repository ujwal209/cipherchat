from collections.abc import Callable
from re import escape
from uuid import uuid4

from bson import ObjectId
from fastapi import HTTPException
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from .chat_models import Attachment, ChatMessage, ConversationSummary, GroupInfo, History, Person, Preferences, SendMessage
from .database import Database, Document
from .security import now_utc

PEOPLE_FIELDS = {"name": 1, "username": 1, "bio": 1, "last_seen": 1, "avatar_url": 1}
VISIBLE_ACCOUNT = {
    "credential_version": {"$exists": True},
    "$or": [{"email_verified": True}, {"verification_required": {"$ne": True}}],
}
PAGE_SIZE = 40


class Messaging:
    def __init__(self, db: Database, online: Callable[[str], bool]) -> None:
        self.db = db
        self.online = online

    def person(self, row: Document, saved: bool = False) -> Person:
        return Person(
            id=row["_id"], name=row["name"], username=row["username"], bio=row.get("bio", ""),
            online=self.online(row["_id"]), avatar_url=row.get("avatar_url"), last_seen=row.get("last_seen"), saved=saved,
        )

    async def peers(self, viewer: str) -> set[str]:
        peers = await self.db.conversations.distinct("members", {"members": viewer})
        owners = await self.db.contacts.distinct("owner_id", {"contact_id": viewer})
        return (set(peers) | set(owners)) - {viewer}

    async def list_people(self, viewer: str, query: str) -> list[Person]:
        term = query.strip()
        visible = {"_id": {"$ne": viewer}, **VISIBLE_ACCOUNT}
        if not term:
            edges = await self.db.contacts.find({"owner_id": viewer}).sort("created_at", -1).limit(100).to_list()
            ids = [edge["contact_id"] for edge in edges]
            rows = await self.db.users.find({"_id": {"$in": ids}, **VISIBLE_ACCOUNT}, PEOPLE_FIELDS).sort("name", 1).to_list()
            suggestions = await self.db.users.find(
                {**visible, "_id": {"$nin": [viewer, *ids]}}, PEOPLE_FIELDS,
            ).sort([("created_at", -1), ("_id", 1)]).limit(12).to_list()
            return [self.person(row, saved=True) for row in rows] + [self.person(row) for row in suggestions]

        handle_only = term.startswith("@")
        needle = term.removeprefix("@").casefold()
        if not needle:
            return []
        if "@" in needle and not handle_only:
            rows = await self.db.users.find({**visible, "email": needle}, PEOPLE_FIELDS).limit(1).to_list()
        else:
            pattern = escape(needle)
            rows = await self.db.users.find(
                {**visible, "username": {"$regex": f"^{pattern}"}}, PEOPLE_FIELDS,
            ).sort("username", 1).limit(30).to_list()
            if len(rows) < 30 and not handle_only:
                other_matches = await self.db.users.find({
                    **visible, "_id": {"$nin": [viewer, *(row["_id"] for row in rows)]},
                    "$and": [{"$or": [
                        {"name": {"$regex": escape(term), "$options": "i"}}, {"username": {"$regex": pattern}},
                    ]}],
                }, PEOPLE_FIELDS).sort("username", 1).limit(30 - len(rows)).to_list()
                rows.extend(other_matches)
        ids = [row["_id"] for row in rows]
        saved = set(await self.db.contacts.distinct("contact_id", {"owner_id": viewer, "contact_id": {"$in": ids}}))
        return [self.person(row, row["_id"] in saved) for row in rows]

    async def existing_person(self, viewer: str, peer: str) -> Person:
        if viewer == peer:
            raise HTTPException(400, "Choose another account.")
        row = await self.db.users.find_one({"_id": peer, **VISIBLE_ACCOUNT}, PEOPLE_FIELDS)
        if not row:
            raise HTTPException(404, "This account is unavailable.")
        return self.person(row)

    async def save_contact(self, viewer: str, peer: str) -> None:
        await self.existing_person(viewer, peer)
        await self.db.contacts.update_one(
            {"owner_id": viewer, "contact_id": peer}, {"$setOnInsert": {"created_at": now_utc()}}, upsert=True,
        )

    async def start(self, viewer: str, peer: str) -> ConversationSummary:
        person = await self.existing_person(viewer, peer)
        members = sorted((viewer, peer))
        pair_key = ":".join(members)
        try:
            await self.db.conversations.update_one({"direct_key": pair_key}, {"$setOnInsert": {
                "_id": uuid4().hex, "members": members, "updated_at": now_utc(), "last_message_id": None,
            }}, upsert=True)
        except DuplicateKeyError:
            # Another participant may have opened the same pair concurrently.
            pass
        chat = await self.db.conversations.find_one({"direct_key": pair_key})
        if not chat:
            raise HTTPException(503, "Could not open the conversation. Try again.")
        await self.set_preferences(viewer, chat["_id"], Preferences(archived=False))
        return await self.summary(viewer, chat["_id"], person)

    async def require_chat(self, viewer: str, chat_id: str) -> Document:
        chat = await self.db.conversations.find_one({"_id": chat_id, "members": viewer})
        if not chat:
            raise HTTPException(404, "Conversation unavailable.")
        return chat

    def other_member(self, chat: Document, viewer: str) -> str:
        return next(member for member in chat["members"] if member != viewer)

    def can_send(self, chat: Document, viewer: str) -> None:
        group = chat.get("group")
        if group and group.get("admins_only") and viewer not in [group["owner_id"], *group.get("admins", [])]:
            raise HTTPException(403, "Only group admins can send messages.")

    def group_info(self, chat: Document) -> GroupInfo | None:
        return GroupInfo(**chat["group"], member_count=len(chat["members"])) if chat.get("group") else None

    def message(self, row: Document, chat: Document, viewer: str) -> ChatMessage:
        mid = row["_id"]
        status = "sent"
        recipients = [chat.get("state", {}).get(member, {}) for member in chat["members"] if member != viewer]
        if viewer == row["sender_id"] and recipients:
            if all(state.get("read_through") and mid <= state["read_through"] for state in recipients):
                status = "read"
            elif all(state.get("delivered_through") and mid <= state["delivered_through"] for state in recipients):
                status = "delivered"
        return ChatMessage(
            id=str(mid), client_id=row["client_id"], conversation_id=row["conversation_id"],
            sender_id=row["sender_id"], content=row["content"], sent_at=row["sent_at"],
            status=status, starred=viewer in row.get("stars", []),
            attachment=Attachment.model_validate(row["attachment"]) if row.get("attachment") else None,
            sender_name=row.get("sender_name"), system=row.get("system", False), reactions=row.get("reactions", {}),
        )

    def chat_summary(
        self, viewer: str, chat: Document, person: Person | None, latest: Document | None, unread: int,
    ) -> ConversationSummary:
        state = chat.get("state", {}).get(viewer, {})
        return ConversationSummary(
            id=chat["_id"], peer=person, group=self.group_info(chat), latest=self.message(latest, chat, viewer) if latest else None,
            unread_count=max(unread, int(state.get("unread", False))),
            **{key: state[key] for key in ("archived", "favorite", "muted", "pinned") if key in state},
        )

    def unread_query(self, chat: Document, viewer: str) -> Document:
        query: Document = {
            "conversation_id": chat["_id"], "sender_id": {"$ne": viewer}, "system": {"$ne": True},
        }
        if not chat.get("group"):
            query["sender_id"] = self.other_member(chat, viewer)
        read_through = chat.get("state", {}).get(viewer, {}).get("read_through")
        if read_through:
            query["_id"] = {"$gt": read_through}
        return query

    async def summary(self, viewer: str, chat_id: str, person: Person | None = None) -> ConversationSummary:
        chat = await self.require_chat(viewer, chat_id)
        latest = await self.db.messages.find_one({"_id": chat["last_message_id"]}) if chat.get("last_message_id") else None
        unread = await self.db.messages.count_documents(self.unread_query(chat, viewer))
        return self.chat_summary(viewer, chat, person, latest, unread)

    async def conversations(self, viewer: str) -> list[ConversationSummary]:
        chats = await self.db.conversations.find({"members": viewer}).sort("updated_at", -1).limit(100).to_list()
        if not chats:
            return []
        peers = [None if chat.get("group") else self.other_member(chat, viewer) for chat in chats]
        people = {row["_id"]: self.person(row) async for row in self.db.users.find({"_id": {"$in": [peer for peer in peers if peer]}}, PEOPLE_FIELDS)}
        latest_ids = [chat["last_message_id"] for chat in chats if chat.get("last_message_id")]
        latest = {row["_id"]: row async for row in self.db.messages.find({"_id": {"$in": latest_ids}})}
        counts_cursor = await self.db.messages.aggregate([
            {"$match": {"$or": [self.unread_query(chat, viewer) for chat in chats]}},
            {"$group": {"_id": "$conversation_id", "count": {"$sum": 1}}},
        ])
        counts = {row["_id"]: row["count"] async for row in counts_cursor}
        return [
            self.chat_summary(
                viewer, chat, (people.get(peer) or Person(id=peer, name="Deleted account", username="", bio="", online=False)) if peer else None,
                latest.get(chat.get("last_message_id")), counts.get(chat["_id"], 0),
            )
            for chat, peer in zip(chats, peers, strict=True)
        ]

    async def history(self, viewer: str, chat_id: str, before: str | None) -> History:
        chat = await self.require_chat(viewer, chat_id)
        query: Document = {"conversation_id": chat_id}
        if before:
            query["_id"] = {"$lt": ObjectId(before)}
        rows = await self.db.messages.find(query).sort("_id", -1).limit(PAGE_SIZE + 1).to_list()
        page = rows[:PAGE_SIZE]
        return History(
            messages=[self.message(row, chat, viewer) for row in reversed(page)],
            next_cursor=str(page[-1]["_id"]) if len(rows) > PAGE_SIZE else None,
        )

    async def send(self, viewer: str, chat_id: str, form: SendMessage) -> tuple[ChatMessage, list[str]]:
        chat = await self.require_chat(viewer, chat_id)
        self.can_send(chat, viewer)
        recipients = [member for member in chat["members"] if member != viewer]
        sender = None
        if chat.get("group"):
            sender = await self.db.users.find_one({"_id": viewer}, PEOPLE_FIELDS)
        else:
            await self.existing_person(viewer, recipients[0])
        key = {"sender_id": viewer, "client_id": str(form.client_id)}
        attachment = None
        if form.attachment_id:
            asset = await self.db.media.find_one({
                "_id": form.attachment_id, "owner_id": viewer, "conversation_id": chat_id,
                "client_id": str(form.client_id), "uploaded_at": {"$exists": True},
            })
            if not asset:
                raise HTTPException(404, "Attachment unavailable.")
            attachment = Attachment(id=asset["_id"], **asset["file"]).model_dump()
        message = {
            **key, "_id": ObjectId(), "content": form.content, "conversation_id": chat_id,
            "sent_at": now_utc(), "attachment": attachment, "sender_name": sender["name"] if sender else None,
        }
        try:
            await self.db.messages.insert_one(message)
        except DuplicateKeyError:
            existing = await self.db.messages.find_one(key)
            if (not existing or existing["conversation_id"] != chat_id or existing["content"] != form.content
                    or existing.get("attachment") != attachment):
                raise HTTPException(409, "This message identifier has already been used.") from None
            message = existing
        await self.db.conversations.update_one({
            "_id": chat_id, "$or": [{"last_message_id": None}, {"last_message_id": {"$lt": message["_id"]}}],
        }, {"$set": {"last_message_id": message["_id"], "updated_at": message["sent_at"]}})
        return self.message(message, chat, viewer), recipients

    async def set_preferences(self, viewer: str, chat_id: str, form: Preferences) -> None:
        values = {f"state.{viewer}.{key}": value for key, value in form.model_dump(exclude_none=True).items()}
        if values:
            result = await self.db.conversations.update_one({"_id": chat_id, "members": viewer}, {"$set": values})
            if result.matched_count:
                return
        await self.require_chat(viewer, chat_id)

    async def advance_receipt(self, viewer: str, chat_id: str, message_id: str, status: str) -> tuple[list[str], bool]:
        chat = await self.require_chat(viewer, chat_id)
        identity = ObjectId(message_id)
        row = await self.db.messages.find_one({
            "_id": identity, "conversation_id": chat_id, "sender_id": {"$ne": viewer}, "system": {"$ne": True},
        }, {"_id": 1})
        if not row:
            return [], bool(chat.get("group"))
        prefix = f"state.{viewer}"
        updates: Document = {"$max": {f"{prefix}.delivered_through": identity}}
        if status == "read":
            updates["$max"][f"{prefix}.read_through"] = identity
            updates["$set"] = {f"{prefix}.unread": False}
        result = await self.db.conversations.update_one({"_id": chat_id, "members": viewer}, updates)
        members = [member for member in chat["members"] if member != viewer] if result.modified_count else []
        return members, bool(chat.get("group"))

    async def react(self, viewer: str, chat_id: str, message_id: str, emoji: str | None) -> tuple[dict[str, str], list[str]]:
        chat = await self.require_chat(viewer, chat_id)
        field = f"reactions.{viewer}"
        changes = {"$set": {field: emoji}} if emoji else {"$unset": {field: ""}}
        updated = await self.db.messages.find_one_and_update(
            {"_id": ObjectId(message_id), "conversation_id": chat_id, "system": {"$ne": True}},
            changes, projection={"reactions": 1}, return_document=ReturnDocument.AFTER,
        )
        if not updated:
            raise HTTPException(404, "Message unavailable.")
        return updated.get("reactions", {}), [member for member in chat["members"] if member != viewer]

    async def star(self, viewer: str, chat_id: str, message_id: str, starred: bool) -> None:
        await self.require_chat(viewer, chat_id)
        operation = "$addToSet" if starred else "$pull"
        result = await self.db.messages.update_one(
            {"_id": ObjectId(message_id), "conversation_id": chat_id}, {operation: {"stars": viewer}},
        )
        if not result.matched_count:
            raise HTTPException(404, "Message unavailable.")

    async def starred(self, viewer: str) -> list[ChatMessage]:
        rows = await self.db.messages.find({"stars": viewer}).sort("_id", -1).limit(100).to_list()
        ids = list({row["conversation_id"] for row in rows})
        chats = {row["_id"]: row async for row in self.db.conversations.find({"_id": {"$in": ids}, "members": viewer})}
        return [self.message(row, chats[row["conversation_id"]], viewer) for row in rows if row["conversation_id"] in chats]
