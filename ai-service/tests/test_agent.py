import asyncio
import copy
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core import settings
from app.main import app
from app.services import agent
from app.services.rag import AskError

DOCS = {
    "src/auth.ts": {"language": "typescript", "lines": [
        "import { hash } from './hash';",
        "export function login(user, password) {",
        "  return verify(password, user.hash);",
        "}",
    ]},
    "src/hash.ts": {"language": "typescript", "lines": ["export function verify(p, h) { return h === p; }"]},
    "README.md": {"language": "markdown", "lines": ["# Demo", "Login demo."]},
    "empty.txt": {"language": "", "lines": []},
}


@pytest.fixture
def view(monkeypatch):
    monkeypatch.setattr(agent, "project_documents", lambda pid: copy.deepcopy(DOCS))
    monkeypatch.setattr(
        agent,
        "search_embeddings",
        lambda pid, q, k: [
            {"path": "src/auth.ts", "content": "\n".join(DOCS["src/auth.ts"]["lines"][1:3]),
             "start_line": 2, "end_line": 3, "score": 0.9, "language": "typescript", "chunk_index": 0}
        ][:k],
    )
    return agent.ProjectView("p1")


# ─── Tools ───────────────────────────────────────────────────
def test_read_file_numbers_lines_and_records_location(view):
    out = view.run("read_file", {"path": "src/auth.ts", "start_line": 2, "end_line": 3})
    assert not out.is_error
    assert '<file path="src/auth.ts" lines="2-3" total_lines="4">' in out.content
    assert "    2  export function login" in out.content and "    3    return verify" in out.content
    assert "continues to line 4" in out.content
    assert out.locations == [{"path": "src/auth.ts", "start_line": 2, "end_line": 3, "score": 0.0}]
    assert out.summary == "lines 2–3 of 4"


def test_read_file_whole_file_and_clamped_ranges(view):
    out = view.run("read_file", {"path": "./README.md", "end_line": 99})
    assert 'lines="1-2"' in out.content and "continues" not in out.content


def test_read_file_caps_lines_per_call(view, monkeypatch):
    monkeypatch.setattr(agent, "MAX_READ_LINES", 2)
    out = view.run("read_file", {"path": "src/auth.ts"})
    assert 'lines="1-2"' in out.content and "start_line=3" in out.content


def test_read_file_unknown_path_suggests_close_matches(view):
    out = view.run("read_file", {"path": "src/auht.ts"})
    assert out.is_error and "src/auth.ts" in out.content


def test_read_file_empty_and_bad_range(view):
    assert "empty" in view.run("read_file", {"path": "empty.txt"}).content
    out = view.run("read_file", {"path": "src/auth.ts", "start_line": 3, "end_line": 2})
    assert out.is_error


def test_find_text_is_case_insensitive_and_scoped(view):
    out = view.run("find_text", {"text": "VERIFY"})
    assert "src/auth.ts:3:" in out.content and "src/hash.ts:1:" in out.content
    assert out.summary == "2 matches in 2 files"
    scoped = view.run("find_text", {"text": "verify", "path_prefix": "src/hash"})
    assert "src/auth.ts" not in scoped.content
    assert view.run("find_text", {"text": "nowhere"}).summary == "no matches"


def test_find_text_caps_matches(view, monkeypatch):
    monkeypatch.setattr(agent, "MAX_FIND_MATCHES", 1)
    out = view.run("find_text", {"text": "e"})
    assert out.content.count("\n") >= 1 and "more matches" in out.content


def test_list_files_with_prefix(view):
    out = view.run("list_files", {})
    assert out.content.split("\n") == sorted(DOCS)
    assert view.run("list_files", {"path_prefix": "src/"}).content == "src/auth.ts\nsrc/hash.ts"
    assert view.run("list_files", {"path_prefix": "nope/"}).is_error


def test_search_code_formats_snippets_with_line_numbers(view):
    out = view.run("search_code", {"query": "login", "top_k": 3})
    assert '<snippet path="src/auth.ts" lines="2-3">' in out.content
    assert "    2  export function login" in out.content
    assert out.locations[0]["score"] == 0.9
    assert out.summary == "1 snippet in 1 file"


@pytest.mark.parametrize(
    "name,raw",
    [
        ("read_file", {}),
        ("read_file", {"path": "a", "start_line": 0}),
        ("search_code", {"query": "x", "extra": 1}),
        ("find_text", "not an object"),
    ],
)
def test_invalid_input_is_reported_not_run(view, name, raw):
    out = view.run(name, raw)
    assert out.is_error and out.summary == "invalid input" and "INVALID_INPUT" in out.content


def test_unknown_tool(view):
    assert view.run("delete_everything", {}).is_error


def test_step_labels():
    assert agent.step_label("search_code", {"query": "auth"}) == "Searched the code for “auth”"
    assert agent.step_label("find_text", {"text": "login", "path_prefix": "src/"}) == "Looked for “login” in src/"
    assert agent.step_label("list_files", {}) == "Listed the project's files"
    assert agent.step_label("read_file", {"path": "a.ts", "start_line": 3, "end_line": 9}) == "Read a.ts:3-9"
    assert agent.step_label("read_file", {"path": "a.ts"}) == "Read a.ts"


def test_tool_definitions_are_streamable_and_closed():
    for tool in agent.TOOLS:
        assert tool["eager_input_streaming"] is True
        assert tool["input_schema"]["additionalProperties"] is False
        assert tool["name"] in agent.INPUTS


# ─── The research loop ───────────────────────────────────────
def tool_use(id, name, input):
    return SimpleNamespace(type="tool_use", id=id, name=name, input=input)


def text(t):
    return SimpleNamespace(type="text", text=t)


def message(content, stop_reason):
    return SimpleNamespace(stop_reason=stop_reason, model="claude-opus-5-5", content=content)


class Turn:
    """One scripted Claude turn: streamed text chunks, then a final message
    (or an exception raised while streaming)."""

    def __init__(self, msg=None, chunks=None, raise_error=None):
        self.msg = msg
        self.chunks = chunks if chunks is not None else (
            ["".join(b.text for b in msg.content if b.type == "text")] if msg else []
        )
        self.raise_error = raise_error

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    @property
    def text_stream(self):
        async def gen():
            for c in self.chunks:
                yield c
            if self.raise_error:
                raise self.raise_error
        return gen()

    async def get_final_message(self):
        return self.msg


@pytest.fixture
def claude(monkeypatch):
    def install(turns):
        calls = []
        queue = list(turns)

        def stream(**kwargs):
            calls.append({**kwargs, "messages": list(kwargs["messages"])})
            return queue.pop(0)

        client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(stream=stream)))
        monkeypatch.setattr(agent, "_get_client", lambda: client)
        return calls

    return install


def run(view, question="How does login work?", history=None):
    async def go():
        return [e async for e in agent.stream_agent_answer(view, "Demo", question, history or [])]
    return asyncio.run(go())


def test_researches_with_tools_then_answers(view, claude):
    turn1 = message([text("Let me look."), tool_use("t1", "read_file", {"path": "src/auth.ts"})], "tool_use")
    turn2 = message([text("Login calls `verify` (`src/auth.ts:2-3`).")], "end_turn")
    calls = claude([Turn(turn1), Turn(turn2, chunks=["Login calls ", "`verify` (`src/auth.ts:2-3`)."])])

    events = run(view)
    types = [e["type"] for e in events]

    assert types == ["delta", "step", "step_done", "delta", "delta", "sources", "done"]
    step = events[1]
    assert step == {"type": "step", "id": "t1", "tool": "read_file", "label": "Read src/auth.ts", "note": "Let me look."}
    assert events[2] == {"type": "step_done", "id": "t1", "summary": "lines 1–4 of 4", "is_error": False}
    assert events[-2]["sources"] == [{"path": "src/auth.ts", "start_line": 1, "end_line": 4, "score": 0.0}]
    assert events[-1]["answer"] == "Login calls `verify` (`src/auth.ts:2-3`)."

    first, second = calls
    assert first["system"] == agent.AGENT_PROMPT and first["tools"] == agent.TOOLS
    assert first["tool_choice"] == {"type": "auto"}
    assert first["fallbacks"] == "default" and first["cache_control"] == {"type": "ephemeral"}
    assert first["messages"][-1]["content"].endswith("Question: How does login work?")
    # The assistant turn goes back unchanged, followed by the matching result
    assert second["messages"][1] == {"role": "assistant", "content": turn1.content}
    result = second["messages"][2]["content"][0]
    assert result["type"] == "tool_result" and result["tool_use_id"] == "t1"
    assert "export function login" in result["content"] and "is_error" not in result


def test_runs_parallel_calls_and_reports_errors(view, claude):
    turn1 = message([
        tool_use("a", "find_text", {"text": "verify"}),
        tool_use("b", "read_file", {"path": "missing.ts"}),
    ], "tool_use")
    calls = claude([Turn(turn1), Turn(message([text("Done.")], "end_turn"))])

    events = run(view)
    steps = [e for e in events if e["type"] == "step"]
    done = [e for e in events if e["type"] == "step_done"]
    assert [s["id"] for s in steps] == ["a", "b"] and steps[1]["note"] == ""
    assert [d["is_error"] for d in done] == [False, True]
    results = calls[1]["messages"][-1]["content"]
    assert [r["tool_use_id"] for r in results] == ["a", "b"]
    assert results[1]["is_error"] is True


def test_invalid_tool_input_goes_back_as_an_error(view, claude):
    turn1 = message([tool_use("x", "read_file", {"start_line": 2})], "tool_use")
    calls = claude([Turn(turn1), Turn(message([text("ok")], "end_turn"))])
    events = run(view)
    assert events[-1]["type"] == "done"
    result = calls[1]["messages"][-1]["content"][0]
    assert result["is_error"] is True and "INVALID_INPUT" in result["content"]


def test_step_limit_forces_an_answer(view, claude, monkeypatch):
    monkeypatch.setattr(agent, "MAX_TOOL_ROUNDS", 1)
    turn1 = message([tool_use("t1", "list_files", {})], "tool_use")
    calls = claude([Turn(turn1), Turn(message([text("Answer.")], "end_turn"))])

    events = run(view)

    assert events[-1]["answer"] == "Answer."
    assert calls[1]["tool_choice"] == {"type": "none"}
    last_user = calls[1]["messages"][-1]["content"]
    assert last_user[-1] == {"type": "text", "text": agent.STEP_LIMIT_NOTE}


def test_large_tool_output_also_ends_research(view, claude, monkeypatch):
    monkeypatch.setattr(agent, "MAX_TOTAL_TOOL_CHARS", 10)
    turn1 = message([tool_use("t1", "list_files", {})], "tool_use")
    calls = claude([Turn(turn1), Turn(message([text("Answer.")], "end_turn"))])
    run(view)
    assert calls[1]["tool_choice"] == {"type": "none"}


def test_refusal_never_runs_tools(view, claude, monkeypatch):
    ran = []
    monkeypatch.setattr(agent.ProjectView, "run", lambda self, n, i: ran.append(n))
    refusal = message([tool_use("t1", "read_file", {"path": "src/a"})], "refusal")
    claude([Turn(refusal, chunks=[])])
    events = run(view)
    assert events[-1]["answer"] == "I can't help with that request."
    assert ran == []


def test_cut_off_tool_call_is_an_error(view, claude):
    claude([Turn(message([tool_use("t1", "read_file", {"path": "src/a"})], "max_tokens"), chunks=[])])
    with pytest.raises(AskError) as info:
        run(view)
    assert info.value.status_code == 502


def test_unparseable_tool_json_retries_the_turn(view, claude):
    final = message([text("Fine.")], "end_turn")
    calls = claude([Turn(chunks=["Checking"], raise_error=ValueError("bad json")), Turn(final)])
    events = run(view)
    assert [e["type"] for e in events] == ["delta", "reset", "delta", "sources", "done"]
    assert len(calls) == 2


def test_unparseable_tool_json_gives_up_after_retries(view, claude):
    claude([Turn(chunks=[], raise_error=ValueError("bad"))] * (agent.MAX_JSON_RETRIES + 1))
    with pytest.raises(AskError):
        run(view)


def test_missing_stop_reason_is_an_error(view, claude):
    claude([Turn(message([text("part")], None))])
    with pytest.raises(AskError) as info:
        run(view)
    assert "closed before" in info.value.message


def test_history_comes_first(view, claude):
    calls = claude([Turn(message([text("ok")], "end_turn"))])
    run(view, history=[{"role": "assistant", "content": "hi"}, {"role": "user", "content": "earlier"}, {"role": "assistant", "content": "answer"}])
    roles = [m["role"] for m in calls[0]["messages"]]
    assert roles == ["user", "assistant", "user"]


def test_sources_are_deduplicated_and_capped(view, claude, monkeypatch):
    monkeypatch.setattr(agent, "MAX_SOURCES", 2)
    turn1 = message([
        tool_use("a", "read_file", {"path": "src/auth.ts"}),
        tool_use("b", "read_file", {"path": "src/auth.ts"}),
        tool_use("c", "search_code", {"query": "login"}),
        tool_use("d", "read_file", {"path": "README.md"}),
    ], "tool_use")
    claude([Turn(turn1), Turn(message([text("ok")], "end_turn"))])
    sources = next(e for e in run(view) if e["type"] == "sources")["sources"]
    assert len(sources) == 2
    assert sources[0]["path"] == "src/auth.ts" and sources[1]["start_line"] == 2


# ─── Endpoint ────────────────────────────────────────────────
def test_agent_stream_without_index_is_404(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")

    def missing(pid):
        raise FileNotFoundError(pid)

    monkeypatch.setattr(agent, "project_documents", missing)
    r = TestClient(app).post("/ask/stream", json={"projectId": "nope", "question": "hi", "agent": True})
    assert r.status_code == 404


def test_agent_stream_endpoint_sends_steps(monkeypatch, view, claude):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    turn1 = message([tool_use("t1", "find_text", {"text": "login"})], "tool_use")
    claude([Turn(turn1), Turn(message([text("It's in `src/auth.ts:2-4`.")], "end_turn"))])

    r = TestClient(app).post("/ask/stream", json={"projectId": "p1", "question": "where is login?", "agent": True})

    events = [json.loads(line) for line in r.text.splitlines() if line]
    assert [e["type"] for e in events] == ["step", "step_done", "delta", "sources", "done"]
    assert events[0]["label"] == "Looked for “login”"
