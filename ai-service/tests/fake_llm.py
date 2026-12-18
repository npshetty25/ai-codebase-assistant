"""A scripted stand-in for the OpenAI-compatible client used by app.services.llm."""
import copy
from types import SimpleNamespace

import openai

try:  # the SDK's HTTP library
    import httpx2 as httpx
except ImportError:  # pragma: no cover
    import httpx

MODEL = "openai/gpt-oss-120b"
_REQUEST = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")


def _chunk(content=None, tool_calls=None, finish=None, model=MODEL):
    return SimpleNamespace(
        model=model,
        choices=[SimpleNamespace(delta=SimpleNamespace(content=content, tool_calls=tool_calls), finish_reason=finish)],
    )


def call(id, name, arguments):
    """A tool call as the model writes it (arguments as JSON text)."""
    return (id, name, arguments)


def reply(text="", finish=None, calls=(), pieces=None, error=None, model=MODEL):
    """One streamed reply: text pieces, then tool calls, then the finish reason.

    `finish` defaults to tool_calls when there are calls, else stop;
    finish="none" ends the stream without one. `error` is raised after the
    chunks.
    """
    chunks = [_chunk(content=p, model=model) for p in (pieces if pieces is not None else ([text] if text else []))]
    for i, (id, name, arguments) in enumerate(calls):
        chunks.append(
            _chunk(
                tool_calls=[
                    SimpleNamespace(index=i, id=id, type="function", function=SimpleNamespace(name=name, arguments=arguments))
                ],
                model=model,
            )
        )
    finish = finish or ("tool_calls" if calls else "stop")
    if finish != "none":
        chunks.append(SimpleNamespace(model=model, choices=[SimpleNamespace(delta=None, finish_reason=finish)]))
    return {"chunks": chunks, "error": error}


def rate_limit(message="Rate limit reached for model on tokens per minute (TPM)"):
    return openai.RateLimitError(message, response=httpx.Response(429, request=_REQUEST), body=None)


def tool_use_failed():
    return openai.BadRequestError(
        "Failed to call a function",
        response=httpx.Response(400, request=_REQUEST),
        body={"code": "tool_use_failed", "message": "Failed to call a function"},
    )


def too_large():
    return openai.APIStatusError("Request too large", response=httpx.Response(413, request=_REQUEST), body=None)


def connection_error():
    return openai.APIConnectionError(request=_REQUEST)


class FakeLLM:
    """Answers create() calls with scripted replies (or raises scripted errors)."""

    def __init__(self, *replies):
        self.replies = list(replies)
        self.calls: list[dict] = []
        self.client = SimpleNamespace(chat=SimpleNamespace(completions=self))

    def add(self, *replies):
        self.replies.extend(replies)

    async def create(self, **kwargs):
        self.calls.append(copy.deepcopy(kwargs))
        if not self.replies:
            raise AssertionError("FakeLLM: no reply scripted for this request")
        item = self.replies.pop(0)
        if isinstance(item, Exception):
            raise item

        async def stream():
            for c in item["chunks"]:
                yield c
            if item["error"] is not None:
                raise item["error"]

        return stream()


def install(monkeypatch, *replies) -> FakeLLM:
    from app.services import llm

    fake = FakeLLM(*replies)
    monkeypatch.setattr(llm, "_get_client", lambda: fake.client)
    return fake
