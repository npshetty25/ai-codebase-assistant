import asyncio
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.api import overview as overview_module
from app.core import settings
from app.main import app
from app.services import overview, rag

from .test_rag import FakeStream, text_message


@pytest.fixture
def fake_claude(monkeypatch):
    def install(message, chunks=None):
        captured = {}

        def stream(**kwargs):
            captured.update(kwargs)
            text = "".join(b.text for b in message.content if b.type == "text")
            return FakeStream(message, [text] if chunks is None else chunks)

        client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(stream=stream)))
        monkeypatch.setattr(rag, "_get_client", lambda: client)
        return captured

    return install


def test_message_has_tree_and_files():
    msg = overview.build_overview_message(
        "Demo", "TypeScript", ["README.md", "src/index.ts"], [{"path": "README.md", "content": "# Demo"}]
    )
    assert 'Project: "Demo"' in msg and "Main language: TypeScript" in msg
    assert "<file_tree>\nREADME.md\nsrc/index.ts\n</file_tree>" in msg
    assert '<file path="README.md">\n# Demo\n</file>' in msg


def test_message_respects_size_limits(monkeypatch):
    monkeypatch.setattr(overview, "MAX_TREE_ENTRIES", 2)
    monkeypatch.setattr(overview, "MAX_FILE_CHARS", 10)
    monkeypatch.setattr(overview, "MAX_TOTAL_CHARS", 60)
    files = [{"path": f"f{i}.txt", "content": "x" * 50} for i in range(5)]
    msg = overview.build_overview_message("Demo", "", ["a", "b", "c", "d"], files)

    assert "… and 2 more files" in msg
    assert "Main language" not in msg
    assert msg.count("<file path=") == 2  # each clipped file is ~25 chars: two fit in 60, a third does not
    assert "(truncated)" in msg


def test_stream_overview_uses_overview_prompt(fake_claude):
    captured = fake_claude(text_message("## What it is\nA demo."), chunks=["## What it is\n", "A demo."])

    async def run():
        return [e async for e in overview.stream_overview("Demo", "", ["a.ts"], [])]

    events = asyncio.run(run())
    assert [e["type"] for e in events] == ["delta", "delta", "done"]
    assert events[-1]["answer"] == "## What it is\nA demo."
    assert captured["system"] == overview.OVERVIEW_PROMPT
    assert captured["messages"][0]["role"] == "user"
    assert captured["fallbacks"] == "default"


def test_overview_endpoint_streams_ndjson(monkeypatch, fake_claude):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    fake_claude(text_message("Overview"))
    client = TestClient(app)

    r = client.post("/overview/stream", json={"projectName": "Demo", "tree": ["a.ts"], "files": [{"path": "a.ts", "content": "x"}]})

    assert r.status_code == 200
    events = [json.loads(line) for line in r.text.splitlines() if line]
    assert events[-1] == {"type": "done", "answer": "Overview", "model": "claude-opus-5-5", "stop_reason": "end_turn"}


def test_overview_endpoint_reports_errors_in_stream(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")

    async def failing(*args, **kwargs):
        raise rag.AskError(429, "Too many requests.")
        yield  # pragma: no cover

    monkeypatch.setattr(overview_module, "stream_overview", failing)
    r = TestClient(app).post("/overview/stream", json={"tree": [], "files": []})
    assert json.loads(r.text.strip()) == {"type": "error", "status": 429, "message": "Too many requests."}


def test_overview_endpoint_validates_input(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    r = TestClient(app).post("/overview/stream", json={"files": [{"path": "", "content": "x"}]})
    assert r.status_code == 422
