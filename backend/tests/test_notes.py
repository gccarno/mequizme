"""Notes and problem reports on questions, and correcting a question after a quiz."""

import json

import pytest

from pristine import pristine_copy

SECTION1 = "0e9ec33c-58a4-5c37-8b1c-f74b08d26523"
SECTION1_KEYS = "B D A B C D D A C B".split()


@pytest.fixture
def content(tmp_path):
    """Edits write to pack files: give each test its own copy."""
    return pristine_copy(tmp_path / "content")


def _quiz(client, mode="practice"):
    att = client.post("/api/attempts", json={"mode": mode, "packId": SECTION1}).json()
    keys = dict(zip((e["item"]["id"] for e in att["items"]), SECTION1_KEYS))
    return att, keys


def _answer(client, att, iid, choice):
    r = client.put(f"/api/attempts/{att['id']}/responses/{iid}", json={"choiceIds": [choice]})
    assert r.status_code == 200, r.text
    return r.json()


def test_notes_and_reports_live_with_the_question(client):
    att, keys = _quiz(client)
    iid = att["items"][0]["item"]["id"]
    r = client.post(f"/api/items/{iid}/notes", json={"kind": "misleading", "text": "'best' is ambiguous here",
                                                     "attemptId": att["id"]})
    assert r.status_code == 201
    report = r.json()
    assert report["kind"] == "misleading" and report["resolvedAt"] is None and report["attemptId"] == att["id"]
    note = client.post(f"/api/items/{iid}/notes", json={"text": "Remember: MLflow logs params"}).json()
    assert note["kind"] == "note"

    # shown with the question in the quiz, even before it's answered
    entry = client.get(f"/api/attempts/{att['id']}").json()["items"][0]
    assert [n["id"] for n in entry["notes"]] == [report["id"], note["id"]]
    assert client.get(f"/api/items/{iid}/notes").json() == entry["notes"]

    assert client.get("/api/notes/count").json() == {"open": 1}
    listed = client.get("/api/notes").json()
    assert [n["id"] for n in listed] == [report["id"]]  # open reports by default
    assert listed[0]["item"]["id"] == iid and listed[0]["item"]["packName"]
    assert {n["id"] for n in client.get("/api/notes", params={"status": "all"}).json()} == {report["id"], note["id"]}

    done = client.patch(f"/api/notes/{report['id']}", json={"resolved": True}).json()
    assert done["resolvedAt"] and client.get("/api/notes/count").json() == {"open": 0}
    assert client.patch(f"/api/notes/{note['id']}", json={"text": "edited"}).json()["text"] == "edited"
    assert client.delete(f"/api/notes/{note['id']}").status_code == 204
    assert len(client.get(f"/api/items/{iid}/notes").json()) == 1


def test_note_validation(client):
    att, _ = _quiz(client)
    iid = att["items"][0]["item"]["id"]
    assert client.post("/api/items/nope/notes", json={"text": "x"}).status_code == 404
    assert client.post(f"/api/items/{iid}/notes", json={"kind": "note", "text": "  "}).status_code == 422
    assert client.post(f"/api/items/{iid}/notes", json={"kind": "bogus", "text": "x"}).status_code == 422
    # a report needs no words: "this is misleading" says enough
    assert client.post(f"/api/items/{iid}/notes", json={"kind": "misleading"}).status_code == 201
    assert client.patch("/api/notes/nope", json={"resolved": True}).status_code == 404


def test_fixing_the_answer_key_rescores_past_attempts(client, content):
    att, keys = _quiz(client, mode="exam")
    first, second = (e["item"]["id"] for e in att["items"][:2])
    wrong = "A" if keys[first] != "A" else "B"
    _answer(client, att, first, wrong)
    _answer(client, att, second, keys[second])
    done = client.post(f"/api/attempts/{att['id']}/submit").json()
    assert done["score"] == 1
    report = client.post(f"/api/items/{first}/notes", json={"kind": "wrong_answer", "text": "A is right"}).json()

    r = client.put(f"/api/items/{first}", json={"answer": {"choiceIds": [wrong]},
                                                "explanation": "Fixed: see the docs.",
                                                "resolveNotes": [report["id"]]})
    assert r.status_code == 200, r.text
    assert r.json()["regraded"] == {"responses": 1, "attempts": 1}
    assert r.json()["item"]["answer"]["choiceIds"] == [wrong]

    after = client.get(f"/api/attempts/{att['id']}").json()
    assert after["score"] == 2
    assert after["items"][0]["response"]["correct"] is True
    assert after["items"][0]["item"]["explanation"] == "Fixed: see the docs."
    assert after["items"][0]["notes"][0]["resolvedAt"]
    # written to the pack file, the source of truth
    pack = next(json.loads(p.read_text(encoding="utf-8")) for p in content.rglob("section1_quiz1.json"))
    saved = next(it for it in pack["items"] if it["id"] == first)
    assert saved["answer"]["choiceIds"] == [wrong] and saved["explanation"] == "Fixed: see the docs."


def test_editing_wording_keeps_scores_and_rejects_broken_questions(client):
    att, keys = _quiz(client)
    entry = att["items"][0]
    iid = entry["item"]["id"]
    _answer(client, att, iid, keys[iid])
    choices = [{**c, "text": c["text"] + " (clarified)"} if c["id"] == "A" else c
               for c in client.get(f"/api/study/items/{iid}").json()["choices"]]
    r = client.put(f"/api/items/{iid}", json={"prompt": "Clearer prompt?", "choices": choices,
                                              "choiceRationales": {"A": "why A", "Z": "stale"}})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["regraded"] == {"responses": 0, "attempts": 0}
    assert body["item"]["prompt"] == "Clearer prompt?"
    assert body["item"]["choiceRationales"] == {"A": "why A"}  # rationales for missing choices dropped
    # explanation cleared by sending an empty string
    assert "explanation" not in client.put(f"/api/items/{iid}", json={"explanation": ""}).json()["item"]

    assert client.put(f"/api/items/{iid}", json={"answer": {"choiceIds": ["Z"]}}).status_code == 422
    assert client.put(f"/api/items/{iid}", json={"prompt": ""}).status_code == 422
    assert client.put("/api/items/nope", json={"prompt": "x"}).status_code == 404
