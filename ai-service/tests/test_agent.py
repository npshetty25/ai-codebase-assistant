import asyncio
import copy
import json

import pytest
from fastapi.testclient import TestClient

from app.core import settings
from app.main import app
from app.services import agent
from app.services.llm import AskError
from tests.fake_llm import MODEL, call, install, rate_limit, reply, tool_use_failed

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


def test_tool_definitions_are_closed_functions():
    for tool in agent.TOOLS:
        assert tool["type"] == "function"
        fn = tool["function"]
        assert fn["parameters"]["additionalProperties"] is False
        assert fn["name"] in agent.INPUTS


def test_limits_follow_the_context_budget(monkeypatch):
    monkeypatch.setattr(settings, "LLM_CONTEXT_CHARS", 40000)
    assert agent.result_limit() == 10000 and agent.total_limit() == 40000
    monkeypatch.setattr(settings, "LLM_CONTEXT_CHARS", 100)
    assert agent.result_limit() == 2000 and agent.total_limit() == 6000


# ─── The research loop ───────────────────────────────────────
def run(view, question="How does login work?", history=None):
    async def go():
        return [e async for e in agent.stream_agent_answer(view, "Demo", question, history or [])]
    return asyncio.run(go())


def test_researches_with_tools_then_answers(view, monkeypatch):
    fake = install(
        monkeypatch,
        reply("Let me look.", calls=[call("t1", "read_file", '{"path": "src/auth.ts"}')]),
        reply(pieces=["Login calls ", "`verify` (`src/auth.ts:2-3`)."]),
    )

    events = run(view)
    types = [e["type"] for e in events]

    assert types == ["delta", "step", "step_done", "delta", "delta", "sources", "done"]
    assert events[1] == {"type": "step", "id": "t1", "tool": "read_file", "label": "Read src/auth.ts", "note": "Let me look."}
    assert events[2] == {"type": "step_done", "id": "t1", "summary": "lines 1–4 of 4", "is_error": False}
    assert events[-2]["sources"] == [{"path": "src/auth.ts", "start_line": 1, "end_line": 4, "score": 0.0}]
    assert events[-1] == {"type": "done", "answer": "Login calls `verify` (`src/auth.ts:2-3`).", "model": MODEL, "stop_reason": "end_turn"}

    first, second = fake.calls
    assert first["messages"][0] == {"role": "system", "content": agent.AGENT_PROMPT}
    assert first["tools"] == agent.TOOLS and first["tool_choice"] == "auto"
    assert first["messages"][-1]["content"].endswith("Question: How does login work?")
    # The assistant turn goes back with its tool call, followed by the result
    assert second["messages"][2] == {
        "role": "assistant",
        "content": "Let me look.",
        "tool_calls": [{"id": "t1", "type": "function", "function": {"name": "read_file", "arguments": '{"path": "src/auth.ts"}'}}],
    }
    result = second["messages"][3]
    assert result["role"] == "tool" and result["tool_call_id"] == "t1"
    assert "export function login" in result["content"]


def test_runs_several_calls_and_reports_errors(view, monkeypatch):
    fake = install(
        monkeypatch,
        reply(calls=[call("a", "find_text", '{"text": "verify"}'), call("b", "read_file", '{"path": "missing.ts"}')]),
        reply("Done."),
    )
    events = run(view)
    steps = [e for e in events if e["type"] == "step"]
    done = [e for e in events if e["type"] == "step_done"]
    assert [s["id"] for s in steps] == ["a", "b"] and steps[1]["note"] == ""
    assert [d["is_error"] for d in done] == [False, True]
    results = [m for m in fake.calls[1]["messages"] if m["role"] == "tool"]
    assert [r["tool_call_id"] for r in results] == ["a", "b"]
    assert results[1]["content"].startswith("Error: No file at missing.ts")
    # A text-less tool turn goes back with null content
    assert fake.calls[1]["messages"][2]["content"] is None


def test_invalid_tool_input_goes_back_as_an_error(view, monkeypatch):
    fake = install(monkeypatch, reply(calls=[call("x", "read_file", '{"start_line": 2}')]), reply("ok"))
    events = run(view)
    assert events[-1]["type"] == "done"
    result = fake.calls[1]["messages"][-1]
    assert result["content"].startswith("Error: ") and "INVALID_INPUT" in result["content"]


def test_unparseable_arguments_go_back_as_an_error(view, monkeypatch):
    fake = install(monkeypatch, reply(calls=[call("x", "read_file", '{"path": "src/au')]), reply("ok"))
    events = run(view)
    assert [e["type"] for e in events][:2] == ["step", "step_done"]
    assert events[1]["is_error"] is True and events[1]["summary"] == "invalid input"
    history = fake.calls[1]["messages"]
    assert history[2]["tool_calls"][0]["function"]["arguments"] == "{}"
    assert "INVALID_JSON" in history[3]["content"]


def test_step_limit_forces_an_answer(view, monkeypatch):
    monkeypatch.setattr(agent, "MAX_TOOL_ROUNDS", 1)
    fake = install(monkeypatch, reply(calls=[call("t1", "list_files", "{}")]), reply("Answer."))

    events = run(view)

    assert events[-1]["answer"] == "Answer."
    assert fake.calls[1]["tool_choice"] == "none"
    assert fake.calls[1]["messages"][-1] == {"role": "user", "content": agent.STEP_LIMIT_NOTE}


def test_tool_calls_on_the_last_round_are_ignored(view, monkeypatch):
    monkeypatch.setattr(agent, "MAX_TOOL_ROUNDS", 1)
    ran = []
    install(monkeypatch, reply(calls=[call("t1", "list_files", "{}")]), reply(calls=[call("t2", "list_files", "{}")]))
    real_run = agent.ProjectView.run
    monkeypatch.setattr(agent.ProjectView, "run", lambda self, n, i: ran.append(n) or real_run(self, n, i))
    events = run(view)
    assert ran == ["list_files"]
    assert events[-1]["answer"] == agent.OUT_OF_STEPS and events[-1]["stop_reason"] == "end_turn"


def test_large_tool_output_also_ends_research(view, monkeypatch):
    monkeypatch.setattr(agent, "total_limit", lambda: 10)
    fake = install(monkeypatch, reply(calls=[call("t1", "list_files", "{}")]), reply("Answer."))
    run(view)
    assert fake.calls[1]["tool_choice"] == "none"


def test_refusal_never_runs_tools(view, monkeypatch):
    ran = []
    monkeypatch.setattr(agent.ProjectView, "run", lambda self, n, i: ran.append(n))
    install(monkeypatch, reply(calls=[call("t1", "read_file", '{"path": "src/a"}')], finish="content_filter"))
    events = run(view)
    assert events[-1]["answer"] == "I can't help with that request."
    assert ran == []


def test_cut_off_tool_call_is_an_error(view, monkeypatch):
    install(monkeypatch, reply(calls=[call("t1", "read_file", '{"path": "src/a"}')], finish="length"))
    with pytest.raises(AskError) as info:
        run(view)
    assert info.value.status_code == 502


def test_unreadable_tool_call_retries_the_turn(view, monkeypatch):
    fake = install(monkeypatch, reply(pieces=["Checking"], finish="none", error=tool_use_failed()), reply("Fine."))
    events = run(view)
    assert [e["type"] for e in events] == ["delta", "reset", "delta", "sources", "done"]
    assert len(fake.calls) == 2


def test_unreadable_tool_call_gives_up_after_retries(view, monkeypatch):
    install(monkeypatch, *[tool_use_failed() for _ in range(agent.MAX_TOOL_RETRIES + 1)])
    with pytest.raises(AskError) as info:
        run(view)
    assert "valid research step" in info.value.message


def test_rate_limits_are_reported(view, monkeypatch):
    install(monkeypatch, rate_limit())
    with pytest.raises(AskError) as info:
        run(view)
    assert info.value.status_code == 429


def test_missing_finish_reason_is_an_error(view, monkeypatch):
    install(monkeypatch, reply("part", finish="none"))
    with pytest.raises(AskError) as info:
        run(view)
    assert "closed before" in info.value.message


def test_history_comes_first(view, monkeypatch):
    fake = install(monkeypatch, reply("ok"))
    run(view, history=[{"role": "assistant", "content": "hi"}, {"role": "user", "content": "earlier"}, {"role": "assistant", "content": "answer"}])
    roles = [m["role"] for m in fake.calls[0]["messages"]]
    assert roles == ["system", "user", "assistant", "user"]


def test_sources_are_deduplicated_and_capped(view, monkeypatch):
    monkeypatch.setattr(agent, "MAX_SOURCES", 2)
    install(
        monkeypatch,
        reply(calls=[
            call("a", "read_file", '{"path": "src/auth.ts"}'),
            call("b", "read_file", '{"path": "src/auth.ts"}'),
            call("c", "search_code", '{"query": "login"}'),
            call("d", "read_file", '{"path": "README.md"}'),
        ]),
        reply("ok"),
    )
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


def test_agent_stream_endpoint_sends_steps(monkeypatch, view):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    install(monkeypatch, reply(calls=[call("t1", "find_text", '{"text": "login"}')]), reply("It's in `src/auth.ts:2-4`."))

    r = TestClient(app).post("/ask/stream", json={"projectId": "p1", "question": "where is login?", "agent": True})

    events = [json.loads(line) for line in r.text.splitlines() if line]
    assert [e["type"] for e in events] == ["step", "step_done", "delta", "sources", "done"]
    assert events[0]["label"] == "Looked for “login”"
