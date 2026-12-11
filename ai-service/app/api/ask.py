"""
/ask endpoints.
Answer a question about a project's code with Claude, using the project's
embedded chunks as context. /ask returns the whole answer; /ask/stream sends
it piece by piece as it is written.
"""
import json
import logging
from typing import AsyncIterator

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from app.models import AskRequest, AskResponse, AskSource
from app.services import ask_question, prepare_question, stream_answer, AskError

logger = logging.getLogger(__name__)

router = APIRouter()

NO_INDEX = "This project has no embeddings yet. Generate embeddings first."


@router.post("/ask", response_model=AskResponse)
async def ask(request: AskRequest):
    """
    Ask a natural-language question about a codebase.

    - **projectId**: Project to search (must have been embedded with /embed)
    - **question**: The question
    - **history**: Earlier turns of the conversation, oldest first
    - **topK**: How many code chunks to give Claude (1-20, default 8)
    """
    try:
        result = await ask_question(
            project_id=request.project_id,
            project_name=request.project_name,
            question=request.question,
            history=[t.model_dump() for t in request.history],
            top_k=request.top_k,
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=NO_INDEX)
    except AskError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    except Exception as e:
        logger.error(f"Ask failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to answer the question.")

    return AskResponse(
        answer=result.answer,
        sources=[AskSource(**s) for s in result.sources],
        model=result.model,
    )


def _line(event: dict) -> str:
    return json.dumps(event, ensure_ascii=False) + "\n"


@router.post("/ask/stream")
async def ask_stream(request: AskRequest):
    """
    Same as /ask, but streams the answer as newline-delimited JSON events:

    - `{"type": "sources", "sources": [...]}`
    - `{"type": "delta", "text": "..."}` (many)
    - `{"type": "done", "answer": "...", "model": "...", "stop_reason": "..."}`
      (`answer` is final: on a refusal it replaces the streamed text)
    - `{"type": "error", "status": 502, "message": "..."}` if it fails midway

    A missing index is reported as a normal 404 before streaming starts.
    """
    try:
        messages, sources = await prepare_question(
            project_id=request.project_id,
            project_name=request.project_name,
            question=request.question,
            history=[t.model_dump() for t in request.history],
            top_k=request.top_k,
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=NO_INDEX)

    async def body() -> AsyncIterator[str]:
        try:
            async for event in stream_answer(messages, sources):
                yield _line(event)
        except AskError as e:
            yield _line({"type": "error", "status": e.status_code, "message": e.message})
        except Exception as e:
            logger.error(f"Streaming ask failed: {e}", exc_info=True)
            yield _line({"type": "error", "status": 500, "message": "Failed to answer the question."})

    return StreamingResponse(
        body(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
