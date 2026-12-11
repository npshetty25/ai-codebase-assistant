import asyncio
from types import SimpleNamespace

import pytest

from app.services import rag

RESULTS = [
    {
        "path": "src/auth.ts",
        "content": "export function login() {}",
        "score": 0.91,
        "chunk_index": 0,
        "start_line": 1,
        "end_line": 1,
        "language": "typescript",
    }
]


def test_build_messages_drops_leading_assistant_and_adds_sources():
    history = [
        {"role": "assistant", "content": "hello"},
        {"role": "user", "content": "first question"},
        {"role": "assistant", "content": "first answer"},
    ]
    msgs = rag.build_messages("Demo", "How does login work?", history, RESULTS)

    assert [m["role"] for m in msgs] == ["user", "assistant", "user"]
    last = msgs[-1]["content"]
    assert 'path="src/auth.ts"' in last and 'lines="1-1"' in last
    assert last.endswith("Question: How does login work?")


class FakeStream:
    def __init__(self, message):
        self.message = message

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def get_final_message(self):
        return self.message


def fake_client(message, captured):
    def stream(**kwargs):
        captured.update(kwargs)
        return FakeStream(message)

    return SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(stream=stream)))


@pytest.fixture
def patched(monkeypatch):
    monkeypatch.setattr(rag, "search_embeddings", lambda *a, **k: RESULTS)

    def install(message):
        captured = {}
        monkeypatch.setattr(rag, "_get_client", lambda: fake_client(message, captured))
        return captured

    return install


def test_ask_question_returns_answer_and_sources(patched):
    message = SimpleNamespace(
        stop_reason="end_turn",
        model="claude-opus-5-5",
        content=[
            SimpleNamespace(type="thinking", thinking=""),
            SimpleNamespace(type="text", text="Login is in `src/auth.ts:1-1`."),
        ],
    )
    captured = patched(message)

    result = asyncio.run(rag.ask_question("p1", "Demo", "How does login work?", [], 8))

    assert result.answer == "Login is in `src/auth.ts:1-1`."
    assert result.sources == [
        {"path": "src/auth.ts", "start_line": 1, "end_line": 1, "score": 0.91}
    ]
    assert captured["model"] == rag.settings.CLAUDE_MODEL
    assert captured["fallbacks"] == "default"
    assert captured["system"] == rag.SYSTEM_PROMPT


def test_ask_question_handles_refusal(patched):
    patched(SimpleNamespace(stop_reason="refusal", model="claude-opus-5-5", content=[]))
    result = asyncio.run(rag.ask_question("p1", "Demo", "q", [], 8))
    assert "can't help" in result.answer
