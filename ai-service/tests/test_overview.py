import asyncio
import json

from fastapi.testclient import TestClient

from app.api import overview as overview_module
from app.core import settings
from app.main import app
from app.services import overview
from app.services.llm import AskError
from tests.fake_llm import MODEL, install, reply


def test_message_has_tree_and_files():
    msg = overview.build_overview_message(
        "Demo", "TypeScript", ["README.md", "src/index.ts"], [{"path": "README.md", "content": "# Demo"}]
    )
    assert 'Project: "Demo"' in msg and "Main language: TypeScript" in msg
    assert "<file_tree>\nREADME.md\nsrc/index.ts\n</file_tree>" in msg
    assert '<file path="README.md">\n# Demo\n</file>' in msg


def test_message_respects_size_limits(monkeypatch):
    monkeypatch.setattr(overview, "MAX_TREE_ENTRIES", 2)
    monkeypatch.setattr(settings, "LLM_CONTEXT_CHARS", 5200)  # files budget 3120, 1500 per file
    files = [{"path": f"f{i}.txt", "content": "x" * 2000} for i in range(5)]
    msg = overview.build_overview_message("Demo", "", ["a", "b", "c", "d"], files)

    assert "… and 2 more files" in msg
    assert "Main language" not in msg
    assert msg.count("<file path=") == 2  # each clipped to 1500: two fit in 3120, a third does not
    assert "(truncated)" in msg


def test_tree_is_cut_by_characters(monkeypatch):
    monkeypatch.setattr(settings, "LLM_CONTEXT_CHARS", 5000)  # tree budget 1500
    tree = [f"src/folder/file{i:04}.ts" for i in range(500)]
    msg = overview.build_overview_message("Demo", "", tree, [])
    shown = msg.split("<file_tree>\n")[1].split("\n</file_tree>")[0].split("\n")
    assert sum(len(p) + 1 for p in shown[:-1]) <= 1500
    assert shown[-1].startswith("… and ") and shown[-1].endswith(" more files")


def test_stream_overview_uses_overview_prompt(monkeypatch):
    fake = install(monkeypatch, reply(pieces=["## What it is\n", "A demo."]))

    async def run():
        return [e async for e in overview.stream_overview("Demo", "", ["a.ts"], [])]

    events = asyncio.run(run())
    assert [e["type"] for e in events] == ["delta", "delta", "done"]
    assert events[-1]["answer"] == "## What it is\nA demo."
    sent = fake.calls[0]["messages"]
    assert sent[0] == {"role": "system", "content": overview.OVERVIEW_PROMPT}
    assert sent[1]["role"] == "user" and "a.ts" in sent[1]["content"]


def test_overview_endpoint_streams_ndjson(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    install(monkeypatch, reply("Overview"))
    client = TestClient(app)

    r = client.post("/overview/stream", json={"projectName": "Demo", "tree": ["a.ts"], "files": [{"path": "a.ts", "content": "x"}]})

    assert r.status_code == 200
    events = [json.loads(line) for line in r.text.splitlines() if line]
    assert events[-1] == {"type": "done", "answer": "Overview", "model": MODEL, "stop_reason": "end_turn"}


def test_overview_endpoint_reports_errors_in_stream(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")

    async def failing(*args, **kwargs):
        raise AskError(429, "Too many requests.")
        yield  # pragma: no cover

    monkeypatch.setattr(overview_module, "stream_overview", failing)
    r = TestClient(app).post("/overview/stream", json={"tree": [], "files": []})
    assert json.loads(r.text.strip()) == {"type": "error", "status": 429, "message": "Too many requests."}


def test_overview_endpoint_validates_input(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    r = TestClient(app).post("/overview/stream", json={"files": [{"path": "", "content": "x"}]})
    assert r.status_code == 422
