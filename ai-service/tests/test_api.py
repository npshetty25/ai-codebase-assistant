from fastapi.testclient import TestClient

from app.main import app
from app.core import settings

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
