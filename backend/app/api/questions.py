"""Your notes on questions, problem reports (misleading, wrong answer key, ...), and correcting a
question in place. Corrections go to the pack file like any other content edit; fixing an
answer key also rescores the answers you already gave to that question."""

from __future__ import annotations

import json
import sqlite3
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, model_validator

from app.api.deps import get_conn, load_item, load_items
from app.core.grading import grade
from app.core.packfile import update_item
from app.core.scheduler import now_utc
from app.core.schema import Resource

router = APIRouter(prefix="/api", tags=["questions"])

Kind = Literal["note", "misleading", "wrong_answer", "outdated", "typo"]
OPEN = "kind != 'note' AND resolved_at IS NULL"


class NoteIn(BaseModel):
    kind: Kind = "note"
    text: str = Field(default="", max_length=5000)
    attemptId: str | None = None

    @model_validator(mode="after")
    def _says_something(self) -> NoteIn:
        self.text = self.text.strip()
        if self.kind == "note" and not self.text:
            raise ValueError("a note needs some text")
        return self


class NotePatch(BaseModel):
    text: str | None = Field(default=None, max_length=5000)
    resolved: bool | None = None


class ChoiceIn(BaseModel):
    id: str = Field(min_length=1, max_length=8)
    text: str = Field(min_length=1, max_length=5000)


class AnswerIn(BaseModel):
    choiceIds: list[str] | None = None
    text: str | None = None
    accepted: list[str] | None = None


class ItemEdit(BaseModel):
    """Fields to replace. Omit a field to keep it; send "" or [] to clear an optional one."""

    prompt: str | None = Field(default=None, min_length=1, max_length=20000)
    choices: list[ChoiceIn] | None = Field(default=None, min_length=2)
    answer: AnswerIn | None = None
    explanation: str | None = Field(default=None, max_length=10000)
    choiceRationales: dict[str, str] | None = None
    resources: list[Resource] | None = None
    topics: list[str] | None = None
    difficulty: int | None = Field(default=None, ge=1, le=5)
    resolveNotes: list[str] = Field(default_factory=list, description="Report ids this edit fixes")


def _note(r: sqlite3.Row) -> dict:
    return {"id": r["id"], "itemId": r["item_id"], "attemptId": r["attempt_id"], "kind": r["kind"],
            "text": r["text"], "createdAt": r["created_at"], "resolvedAt": r["resolved_at"]}


def notes_for(conn: sqlite3.Connection, item_ids: list[str]) -> dict[str, list[dict]]:
    """item id -> its notes, oldest first."""
    out: dict[str, list[dict]] = {}
    if not item_ids:
        return out
    rows = conn.execute(f"SELECT * FROM item_notes WHERE item_id IN ({','.join('?' * len(item_ids))}) "
                        "ORDER BY created_at, rowid", item_ids)
    for r in rows:
        out.setdefault(r["item_id"], []).append(_note(r))
    return out


def _get_note(conn, note_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM item_notes WHERE id = ?", (note_id,)).fetchone()
    if not row:
        raise HTTPException(404, "note not found")
    return row


def regrade(conn: sqlite3.Connection, item: dict) -> dict:
    """Grade every answer already given to this question against its current key."""
    changed: set[str] = set()
    n = 0
    rows = conn.execute("SELECT attempt_id, choice_ids, text, correct FROM responses "
                        "WHERE item_id = ? AND answered_at IS NOT NULL", (item["id"],)).fetchall()
    for r in rows:
        ok = grade(item, json.loads(r["choice_ids"]) if r["choice_ids"] else None, r["text"])
        new = None if ok is None else int(ok)
        if new != r["correct"]:
            conn.execute("UPDATE responses SET correct = ? WHERE attempt_id = ? AND item_id = ?",
                         (new, r["attempt_id"], item["id"]))
            changed.add(r["attempt_id"])
            n += 1
    for aid in changed:
        conn.execute("""UPDATE attempts SET score = (SELECT COUNT(*) FROM responses
                                                     WHERE attempt_id = attempts.id AND correct = 1)
                        WHERE id = ? AND submitted_at IS NOT NULL""", (aid,))
    return {"responses": n, "attempts": len(changed)}


# --- notes -----------------------------------------------------------------------------------

@router.get("/items/{item_id}/notes")
def item_notes(item_id: str, conn: sqlite3.Connection = Depends(get_conn)) -> list[dict]:
    return notes_for(conn, [item_id]).get(item_id, [])


@router.post("/items/{item_id}/notes", status_code=201)
def add_note(item_id: str, body: NoteIn, conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    load_item(conn, item_id)  # 404 for an unknown question
    if body.attemptId and not conn.execute("SELECT 1 FROM attempts WHERE id = ?", (body.attemptId,)).fetchone():
        raise HTTPException(404, "attempt not found")
    note_id = str(uuid.uuid4())
    conn.execute("INSERT INTO item_notes (id, item_id, attempt_id, kind, text, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                 (note_id, item_id, body.attemptId, body.kind, body.text, now_utc().isoformat()))
    return _note(_get_note(conn, note_id))


@router.get("/notes")
def list_notes(status: Literal["open", "all"] = "open", conn: sqlite3.Connection = Depends(get_conn)) -> list[dict]:
    """Open problem reports (or every note), newest first, each with a preview of its question."""
    where = OPEN if status == "open" else "1"
    notes = [_note(r) for r in conn.execute(f"SELECT * FROM item_notes WHERE {where} ORDER BY created_at DESC, rowid DESC")]
    items = load_items(conn, sorted({n["itemId"] for n in notes}))
    for n in notes:
        it = items.get(n["itemId"])
        n["item"] = ({"id": it["id"], "prompt": it["prompt"], "packId": it["packId"], "packName": it["packName"]}
                     if it else {"id": n["itemId"], "missing": True})
    return notes


@router.get("/notes/count")
def count_notes(conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    return {"open": conn.execute(f"SELECT COUNT(*) FROM item_notes WHERE {OPEN}").fetchone()[0]}


@router.patch("/notes/{note_id}")
def update_note(note_id: str, body: NotePatch, conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    row = _get_note(conn, note_id)
    if body.text is not None:
        text = body.text.strip()
        if row["kind"] == "note" and not text:
            raise HTTPException(422, "a note needs some text")
        conn.execute("UPDATE item_notes SET text = ? WHERE id = ?", (text, note_id))
    if body.resolved is not None:
        conn.execute("UPDATE item_notes SET resolved_at = ? WHERE id = ?",
                     (now_utc().isoformat() if body.resolved else None, note_id))
    return _note(_get_note(conn, note_id))


@router.delete("/notes/{note_id}", status_code=204)
def delete_note(note_id: str, conn: sqlite3.Connection = Depends(get_conn)) -> Response:
    _get_note(conn, note_id)
    conn.execute("DELETE FROM item_notes WHERE id = ?", (note_id,))
    return Response(status_code=204)


# --- corrections -----------------------------------------------------------------------------

REQUIRED = {"prompt", "answer", "choices"}


@router.put("/items/{item_id}")
def edit_item(item_id: str, body: ItemEdit, request: Request, conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    changes = body.model_dump(exclude_unset=True, exclude={"resolveNotes"}, mode="json")

    def change(item: dict) -> dict:
        for k, v in changes.items():
            if v in (None, "", [], {}):
                if k not in REQUIRED:
                    item.pop(k, None)
            else:
                item[k] = v
        if item.get("choiceRationales"):
            ids = {c["id"] for c in item.get("choices") or []}
            item["choiceRationales"] = {k: v for k, v in item["choiceRationales"].items() if k in ids}
            if not item["choiceRationales"]:
                item.pop("choiceRationales")
        return item

    saved = update_item(conn, request.app.state.content_dir, item_id, change)
    regraded = regrade(conn, saved) if {"answer", "choices"} & changes.keys() else {"responses": 0, "attempts": 0}
    for note_id in body.resolveNotes:
        conn.execute("UPDATE item_notes SET resolved_at = COALESCE(resolved_at, ?) WHERE id = ? AND item_id = ?",
                     (now_utc().isoformat(), note_id, item_id))
    return {"item": saved, "regraded": regraded}
