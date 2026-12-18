import asyncio

import pytest

from app.core import settings
from app.services import llm, rag
from tests.fake_llm import MODEL, connection_error, install, rate_limit, reply, too_large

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


def test_history_keeps_the_newest_turns_within_budget(monkeypatch):
    monkeypatch.setattr(settings, "LLM_CONTEXT_CHARS", 5000)  # history budget 1000
    history = [
        {"role": "user", "content": "old " * 400},
        {"role": "assistant", "content": "older answer " * 50},
        {"role": "user", "content": "recent question"},
        {"role": "assistant", "content": "recent answer"},
    ]
    msgs = rag.history_messages(history)
    assert msgs[-1]["content"] == "recent answer"
    assert sum(len(m["content"]) for m in msgs) <= 1000
    assert msgs[0]["role"] == "user" and msgs[0]["content"].endswith("(shortened)")
    assert len(msgs) == 4


def test_context_stops_at_budget(monkeypatch):
    monkeypatch.setattr(settings, "LLM_CONTEXT_CHARS", 1000)  # context budget 4000 (minimum)
    big = [dict(RESULTS[0], content="x" * 1500, path=f"f{i}.ts") for i in range(5)]
    text = rag.build_context(big)
    assert text.count("<source ") == 2
    # One oversized source is still sent rather than nothing
    assert rag.build_context([dict(RESULTS[0], content="y" * 9000)]).count("<source ") == 1


@pytest.fixture
def search(monkeypatch):
    monkeypatch.setattr(rag, "search_embeddings", lambda *a, **k: RESULTS)


async def collect(messages, sources):
    return [e async for e in rag.stream_answer(messages, sources)]


def test_ask_question_returns_answer_and_sources(search, monkeypatch):
    fake = install(monkeypatch, reply("Login is in `src/auth.ts:1-1`."))

    result = asyncio.run(rag.ask_question("p1", "Demo", "How does login work?", [], 8))

    assert result.answer == "Login is in `src/auth.ts:1-1`."
    assert result.model == MODEL
    assert result.sources == [{"path": "src/auth.ts", "start_line": 1, "end_line": 1, "score": 0.91}]
    sent = fake.calls[0]
    assert sent["model"] == settings.LLM_MODEL and sent["stream"] is True
    assert sent["messages"][0] == {"role": "system", "content": rag.SYSTEM_PROMPT}
    assert sent["messages"][-1]["content"].endswith("Question: How does login work?")
    assert sent["max_completion_tokens"] == settings.LLM_MAX_TOKENS
    assert "tools" not in sent


def test_reasoning_effort_is_sent_only_when_set(search, monkeypatch):
    fake = install(monkeypatch, reply("a"), reply("b"))
    monkeypatch.setattr(settings, "LLM_REASONING_EFFORT", "low")
    asyncio.run(rag.ask_question("p1", "Demo", "q", [], 8))
    monkeypatch.setattr(settings, "LLM_REASONING_EFFORT", "")
    asyncio.run(rag.ask_question("p1", "Demo", "q", [], 8))
    assert fake.calls[0]["reasoning_effort"] == "low"
    assert "reasoning_effort" not in fake.calls[1]


def test_content_filter_is_a_refusal(search, monkeypatch):
    install(monkeypatch, reply("partial", finish="content_filter"))
    result = asyncio.run(rag.ask_question("p1", "Demo", "q", [], 8))
    assert "can't help" in result.answer


def test_stream_answer_yields_sources_deltas_then_done(search, monkeypatch):
    install(monkeypatch, reply(pieces=["Hello", "", " world"]))
    messages, sources = asyncio.run(rag.prepare_question("p1", "Demo", "q", [], 8))

    events = asyncio.run(collect(messages, sources))

    assert [e["type"] for e in events] == ["sources", "delta", "delta", "done"]
    assert events[0]["sources"][0]["path"] == "src/auth.ts"
    assert "".join(e["text"] for e in events if e["type"] == "delta") == "Hello world"
    assert events[-1] == {"type": "done", "answer": "Hello world", "model": MODEL, "stop_reason": "end_turn"}


def test_stream_answer_marks_truncated_answers(monkeypatch):
    install(monkeypatch, reply("long answer", finish="length"))
    events = asyncio.run(collect([], []))
    assert events[-1]["stop_reason"] == "max_tokens"
    assert events[-1]["answer"].startswith("long answer") and "length limit" in events[-1]["answer"]


async def _run_until_error(gen):
    seen = []
    with pytest.raises(llm.AskError) as info:
        async for event in gen:
            seen.append(event["type"])
    return seen, info.value


def test_stream_answer_maps_midstream_errors(monkeypatch):
    install(monkeypatch, reply(pieces=["Hel"], finish="none", error=connection_error()))
    seen, err = asyncio.run(_run_until_error(rag.stream_answer([], [])))
    assert seen == ["sources", "delta"]
    assert err.status_code == 502


def test_broken_connection_mid_stream_is_reported(monkeypatch):
    from tests.fake_llm import httpx

    install(monkeypatch, reply(pieces=["Hel"], finish="none", error=httpx.RemoteProtocolError("peer closed")))
    seen, err = asyncio.run(_run_until_error(rag.stream_answer([], [])))
    assert seen == ["sources", "delta"]
    assert err.status_code == 502 and "closed before" in err.message


def test_stream_answer_treats_missing_finish_reason_as_cut_off(monkeypatch):
    install(monkeypatch, reply(pieces=["Login ", "is han"], finish="none"))
    seen, err = asyncio.run(_run_until_error(rag.stream_answer([], [])))
    assert seen == ["sources", "delta", "delta"]
    assert err.status_code == 502 and "closed before" in err.message


@pytest.mark.parametrize(
    "error,status,words",
    [
        (rate_limit(), 429, "per-minute"),
        (rate_limit("Rate limit reached for model on tokens per day (TPD): Limit 200000"), 429, "Today's free AI quota"),
        (too_large(), 413, "too large"),
        (connection_error(), 502, "Could not reach"),
    ],
)
def test_provider_errors_become_friendly_messages(monkeypatch, error, status, words):
    install(monkeypatch, error)
    seen, err = asyncio.run(_run_until_error(rag.stream_answer([], [])))
    assert seen == ["sources"]
    assert err.status_code == status and words in err.message


def test_missing_api_key_is_explained(monkeypatch):
    monkeypatch.setattr(settings, "LLM_API_KEY", "")
    monkeypatch.setattr(llm, "_client", None)
    seen, err = asyncio.run(_run_until_error(rag.stream_answer([], [])))
    assert err.status_code == 500 and "GROQ_API_KEY" in err.message
