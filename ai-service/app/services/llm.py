"""
The language model: any OpenAI-compatible chat completions API.

The default is Groq's free tier (`openai/gpt-oss-120b`), but LLM_BASE_URL,
LLM_API_KEY and LLM_MODEL point it anywhere that speaks the same API (Groq,
Gemini's OpenAI endpoint, OpenRouter, a local Ollama, ...).

Replies are streamed. `stream_turn` yields text events and then one `Turn`
with the full text, any tool calls and the stop reason. Stop reasons use the
names the rest of the app already knows: end_turn, max_tokens, tool_use,
refusal.
"""
import logging
from dataclasses import dataclass, field
from typing import AsyncIterator

import openai

from app.core import settings

try:  # the HTTP library the SDK streams with (named httpx2 in newer releases)
    import httpx2 as _http
except ImportError:  # pragma: no cover
    import httpx as _http

logger = logging.getLogger(__name__)

# The provider's finish_reason, in the app's terms
STOP_REASONS = {
    "stop": "end_turn",
    "length": "max_tokens",
    "tool_calls": "tool_use",
    "function_call": "tool_use",
    "content_filter": "refusal",
}


class AskError(Exception):
    """A failure with an HTTP status and a message safe to show users."""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


class ToolCallFailed(AskError):
    """The model wrote a tool call the provider couldn't parse (Groq's
    `tool_use_failed`). Retrying the turn usually works."""


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: str  # JSON text, as the model wrote it


@dataclass
class Turn:
    text: str
    model: str
    stop_reason: str | None
    tool_calls: list[ToolCall] = field(default_factory=list)


_client: openai.AsyncOpenAI | None = None


def _get_client() -> openai.AsyncOpenAI:
    """Create the client once."""
    global _client
    if not settings.LLM_API_KEY:
        raise AskError(
            500,
            "The AI service has no language model key. Set GROQ_API_KEY "
            "(free at https://console.groq.com/keys).",
        )
    if _client is None:
        # The SDK retries 429s and 5xx itself, waiting as long as the
        # provider's retry-after asks (up to a minute).
        _client = openai.AsyncOpenAI(
            base_url=settings.LLM_BASE_URL,
            api_key=settings.LLM_API_KEY,
            max_retries=2,
            timeout=120,
        )
    return _client


def to_ask_error(error: Exception) -> AskError | None:
    """Map an SDK error to a user-facing AskError (None if it isn't one we know)."""
    if isinstance(error, openai.AuthenticationError):
        return AskError(500, "The AI service's language model key (GROQ_API_KEY) is invalid.")
    if isinstance(error, openai.PermissionDeniedError):
        return AskError(500, f"The language model key can't use {settings.LLM_MODEL}.")
    if isinstance(error, openai.NotFoundError):
        return AskError(500, f"The model {settings.LLM_MODEL} isn't available. Check LLM_MODEL.")
    if isinstance(error, openai.RateLimitError):
        text = str(error.message).lower()
        if "per day" in text or "(tpd)" in text or "(rpd)" in text:
            return AskError(429, "Today's free AI quota is used up. Please try again later.")
        return AskError(429, "The free AI plan is busy (per-minute limit). Please try again in a minute.")
    if isinstance(error, openai.BadRequestError) and (
        getattr(error, "code", None) == "tool_use_failed" or "tool_use_failed" in str(error.message)
    ):
        return ToolCallFailed(502, "The model wrote a research step that couldn't be read.")
    if isinstance(error, openai.APIStatusError) and error.status_code == 413:
        return AskError(
            413,
            "This request is too large for the free AI plan. Ask about a narrower part of the code.",
        )
    if isinstance(error, openai.APIConnectionError):
        return AskError(502, "Could not reach the language model API.")
    if isinstance(error, openai.APIStatusError):
        logger.error(f"Language model API error {error.status_code}: {error.message}")
        return AskError(502, f"Language model API error ({error.status_code}).")
    if isinstance(error, openai.APIError):
        # An error event in the middle of a stream
        logger.error(f"Language model stream error: {error.message}")
        return AskError(502, "The language model reported an error. Please try again.")
    return None


async def stream_turn(
    messages: list[dict],
    *,
    tools: list[dict] | None = None,
    tool_choice: str = "auto",
    max_tokens: int | None = None,
) -> AsyncIterator[dict | Turn]:
    """Stream one reply: yields {"type": "delta", "text"} for each piece of
    text, then a Turn. `messages` include the system message.

    Raises AskError on failure, possibly after some deltas were sent.
    """
    kwargs: dict = {
        "model": settings.LLM_MODEL,
        "messages": messages,
        "stream": True,
        "max_completion_tokens": max_tokens or settings.LLM_MAX_TOKENS,
    }
    if settings.LLM_REASONING_EFFORT:
        kwargs["reasoning_effort"] = settings.LLM_REASONING_EFFORT
    if tools:
        kwargs["tools"] = tools
        kwargs["tool_choice"] = tool_choice

    text: list[str] = []
    calls: dict[int, dict] = {}
    model = settings.LLM_MODEL
    finish: str | None = None
    try:
        stream = await _get_client().chat.completions.create(**kwargs)
        async for chunk in stream:
            model = chunk.model or model
            if not chunk.choices:
                continue
            choice = chunk.choices[0]
            delta = choice.delta
            if delta is not None:
                if delta.content:
                    text.append(delta.content)
                    yield {"type": "delta", "text": delta.content}
                for tc in delta.tool_calls or []:
                    index = tc.index if tc.index is not None else len(calls)
                    slot = calls.setdefault(index, {"id": "", "name": "", "arguments": ""})
                    if tc.id:
                        slot["id"] = tc.id
                    if tc.function is not None:
                        slot["name"] += tc.function.name or ""
                        slot["arguments"] += tc.function.arguments or ""
            if choice.finish_reason:
                finish = choice.finish_reason
    except openai.APIError as error:
        mapped = to_ask_error(error)
        if mapped is None:
            raise
        raise mapped from error
    except _http.TransportError as error:
        # The connection broke mid-stream (the SDK only wraps errors before it starts)
        logger.error(f"Language model stream broke: {error!r}")
        raise AskError(502, "The connection to the language model closed before the answer was finished.") from error

    if finish is None:
        logger.error("Language model stream ended without a finish reason")
        raise AskError(502, "The connection to the language model closed before the answer was finished.")

    yield Turn(
        text="".join(text),
        model=model,
        stop_reason=STOP_REASONS.get(finish, finish),
        tool_calls=[
            ToolCall(id=c["id"] or f"call_{i}", name=c["name"], arguments=c["arguments"])
            for i, c in sorted(calls.items())
        ],
    )


def final_answer(turn: Turn) -> str:
    """The answer to show once the model has finished.

    On a refusal any partial text is discarded, so clients must replace
    what they streamed with this.
    """
    if turn.stop_reason == "refusal":
        return "I can't help with that request."
    answer = turn.text.strip()
    if turn.stop_reason == "max_tokens":
        answer += "\n\n_(Answer cut off because it reached the length limit.)_"
    return answer.strip() or "(No answer was returned.)"


async def stream_chat(system: str, messages: list[dict], max_tokens: int | None = None) -> AsyncIterator[dict]:
    """Stream one reply as events:

    - {"type": "delta", "text": "..."}        each new piece of text
    - {"type": "done", "answer", "model", "stop_reason"}   last; `answer` is
      final (on a refusal it replaces the streamed text)

    Raises AskError on failure, possibly after some deltas were sent.
    """
    async for item in stream_turn([{"role": "system", "content": system}, *messages], max_tokens=max_tokens):
        if isinstance(item, Turn):
            yield {"type": "done", "answer": final_answer(item), "model": item.model, "stop_reason": item.stop_reason}
        else:
            yield item
