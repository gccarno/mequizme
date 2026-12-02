"""Accept or reject AI drafts. Used by the Drafts page (api/drafts.py) and by decisions made
on the phone (cloud/sync.py pull_decisions), so both go through the same rules."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.core.packfile import update_item
from app.core.schema import Resource


class Edits(BaseModel):
    """Reviewer's changes, applied before accepting."""

    explanation: str | None = Field(default=None, max_length=10000)
    choiceRationales: dict[str, str] | None = None
    resources: list[Resource] | None = None
    topics: list[str] | None = None
    difficulty: int | None = Field(default=None, ge=1, le=5)


def is_draft(item: dict) -> bool:
    return bool(item.get("draft")) or item.get("status") == "draft"


def accept_item(conn: sqlite3.Connection, content_dir: Path, item_id: str, edits: Edits | None = None) -> dict:
    changes = edits.model_dump(exclude_unset=True, mode="json") if edits else {}

    def change(item: dict) -> dict:
        if not is_draft(item):
            raise HTTPException(409, "nothing to review on this item")
        for k, v in changes.items():
            if v in (None, "", [], {}):
                item.pop(k, None)
            else:
                item[k] = v
        item.pop("draft", None)
        item["status"] = "reviewed"
        return item

    return update_item(conn, content_dir, item_id, change)


def reject_item(conn: sqlite3.Connection, content_dir: Path, item_id: str) -> dict | None:
    """A generated question is deleted; suggested field changes are rolled back.
    Returns the saved item, or None if it was deleted."""

    def change(item: dict) -> dict | None:
        draft = item.get("draft")
        if item.get("status") == "draft":
            return None
        if not draft:
            raise HTTPException(409, "nothing to review on this item")
        previous = draft.get("previous") or {}
        for f in draft.get("fields", []):
            if f in previous:
                item[f] = previous[f]
            else:
                item.pop(f, None)
        item.pop("draft", None)
        return item

    return update_item(conn, content_dir, item_id, change)
