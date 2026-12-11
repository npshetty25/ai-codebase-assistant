import json

from fastapi.testclient import TestClient

from app.main import app
from app.core import settings
from app.api import ask as ask_module

client = TestClient(app)


def test_health_is_public(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "secret")
    assert client.get("/health").status_code == 200


def test_token_required_when_configured(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "secret")
    body = {"projectId": "abc", "query": "x"}
    assert client.post("/query", json=body).status_code == 401
    r = client.post("/query", json=body, headers={"X-Internal-Token": "wrong"})
    assert r.status_code == 401


def test_rejects_path_like_project_ids(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    r = client.post("/query", json={"projectId": "../../etc", "query": "x"})
    assert r.status_code == 422
    r = client.delete("/embed/..%2F..%2Fx")
    assert r.status_code in (400, 404)


def test_ask_without_index_returns_404(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    r = client.post("/ask", json={"projectId": "neverembedded", "question": "hi"})
    assert r.status_code == 404
    r = client.post("/ask/stream", json={"projectId": "neverembedded", "question": "hi"})
    assert r.status_code == 404


def test_ask_stream_sends_ndjson_events(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")

    async def fake_prepare(**kwargs):
        return [], [{"path": "a.py", "start_line": 1, "end_line": 2, "score": 0.5}]

    async def fake_stream(messages, sources):
        yield {"type": "sources", "sources": sources}
        yield {"type": "delta", "text": "Hi"}
        raise ask_module.AskError(429, "Too many requests.")

    monkeypatch.setattr(ask_module, "prepare_question", fake_prepare)
    monkeypatch.setattr(ask_module, "stream_answer", fake_stream)

    r = client.post("/ask/stream", json={"projectId": "p1", "question": "hi"})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("application/x-ndjson")
    events = [json.loads(line) for line in r.text.splitlines() if line]
    assert [e["type"] for e in events] == ["sources", "delta", "error"]
    assert events[-1] == {"type": "error", "status": 429, "message": "Too many requests."}
