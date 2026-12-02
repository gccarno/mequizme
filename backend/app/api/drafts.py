"""Review AI drafts: list them, accept (optionally with edits), or reject."""

from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, Depends, Request

from app.api.deps import get_conn, topic_names
from app.core.drafts import Edits, accept_item, reject_item

router = APIRouter(prefix="/api", tags=["drafts"])


@router.get("/drafts")
def list_drafts(exam: str | None = None, conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    q = ("SELECT i.body, i.pack_id, p.name AS pack_name, p.exam FROM items i JOIN packs p ON p.id = i.pack_id "
         "WHERE (i.status = 'draft' OR json_extract(i.body, '$.draft') IS NOT NULL)")
    args: tuple = ()
    if exam:
        q += " AND p.exam = ?"
        args = (exam,)
    items = []
    pack_ids = set()
    for r in conn.execute(q + " ORDER BY p.path, i.position", args):
        body = json.loads(r["body"])
        body.update(packId=r["pack_id"], packName=r["pack_name"], exam=r["exam"])
        pack_ids.add(r["pack_id"])
        items.append(body)
    return {"items": items, "topicNames": topic_names(conn, pack_ids) if pack_ids else {}}


@router.get("/drafts/count")
def count_drafts(conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    row = conn.execute(
        "SELECT COUNT(*) AS n FROM items WHERE status = 'draft' OR json_extract(body, '$.draft') IS NOT NULL"
    ).fetchone()
    return {"count": row["n"]}


@router.post("/items/{item_id}/accept")
def accept(item_id: str, request: Request, edits: Edits | None = None,
           conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    return accept_item(conn, request.app.state.content_dir, item_id, edits)


@router.post("/items/{item_id}/reject")
def reject(item_id: str, request: Request, conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    saved = reject_item(conn, request.app.state.content_dir, item_id)
    return {"deleted": saved is None, "item": saved}
