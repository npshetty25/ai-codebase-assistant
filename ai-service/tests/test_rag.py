import asyncio
from types import SimpleNamespace

import anthropic
import httpx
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
    """Stands in for the SDK's message stream: yields `chunks` as text,
    then optionally raises `error`, then returns `message`."""

    def __init__(self, message, chunks, error=None):
        self.message = message
        self.chunks = chunks
        self.error = error

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    @property
    def text_stream(self):
        async def gen():
            for c in self.chunks:
                yield c
            if self.error:
                raise self.error

        return gen()

    async def get_final_message(self):
        return self.message


def text_message(text, stop_reason="end_turn"):
    return SimpleNamespace(
        stop_reason=stop_reason,
        model="claude-opus-5-5",
        content=[
            SimpleNamespace(type="thinking", thinking=""),
            SimpleNamespace(type="text", text=text),
        ],
    )


@pytest.fixture
def patched(monkeypatch):
    monkeypatch.setattr(rag, "search_embeddings", lambda *a, **k: RESULTS)

    def install(message, chunks=None, error=None):
        captured = {}

        def stream(**kwargs):
            captured.update(kwargs)
            text = "".join(b.text for b in message.content if b.type == "text")
            return FakeStream(message, [text] if chunks is None else chunks, error)

        client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(stream=stream)))
        monkeypatch.setattr(rag, "_get_client", lambda: client)
        return captured

    return install


async def collect(messages, sources):
    return [e async for e in rag.stream_answer(messages, sources)]


def test_ask_question_returns_answer_and_sources(patched):
    captured = patched(text_message("Login is in `src/auth.ts:1-1`."))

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


def test_stream_answer_yields_sources_deltas_then_done(patched):
    patched(text_message("Hello world"), chunks=["Hello", "", " world"])
    messages, sources = asyncio.run(rag.prepare_question("p1", "Demo", "q", [], 8))

    events = asyncio.run(collect(messages, sources))

    assert [e["type"] for e in events] == ["sources", "delta", "delta", "done"]
    assert events[0]["sources"][0]["path"] == "src/auth.ts"
    assert "".join(e["text"] for e in events if e["type"] == "delta") == "Hello world"
    assert events[-1]["answer"] == "Hello world"
    assert events[-1]["stop_reason"] == "end_turn"


def test_stream_answer_refusal_replaces_partial_text(patched):
    message = text_message("partial", stop_reason="refusal")
    patched(message, chunks=["partial"])
    events = asyncio.run(collect([], []))
    assert events[-1]["type"] == "done"
    assert events[-1]["answer"] == "I can't help with that request."


def test_stream_answer_marks_truncated_answers(patched):
    patched(text_message("long answer", stop_reason="max_tokens"))
    events = asyncio.run(collect([], []))
    assert events[-1]["answer"].startswith("long answer")
    assert "length limit" in events[-1]["answer"]


def test_stream_answer_maps_midstream_errors(patched):
    request = httpx.Request("POST", "https://api.anthropic.com/v1/messages")
    error = anthropic.APIConnectionError(request=request)
    patched(text_message("x"), chunks=["Hel"], error=error)

    async def run():
        seen = []
        with pytest.raises(rag.AskError) as info:
            async for event in rag.stream_answer([], []):
                seen.append(event["type"])
        return seen, info.value

    seen, err = asyncio.run(run())
    assert seen == ["sources", "delta"]
    assert err.status_code == 502


def test_stream_answer_treats_missing_stop_reason_as_cut_off(patched):
    # The stream ended (connection closed) before Claude finished
    patched(text_message("Login is han", stop_reason=None), chunks=["Login ", "is han"])

    async def run():
        seen = []
        with pytest.raises(rag.AskError) as info:
            async for event in rag.stream_answer([], []):
                seen.append(event["type"])
        return seen, info.value

    seen, err = asyncio.run(run())
    assert seen == ["sources", "delta", "delta"]
    assert err.status_code == 502
    assert "closed before" in err.message
