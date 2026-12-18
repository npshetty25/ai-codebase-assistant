"""
/overview/stream: the language model writes an architecture overview of a project
(Markdown with a Mermaid diagram), streamed as newline-delimited JSON.
"""
import json
import logging
from typing import AsyncIterator

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.models import OverviewRequest
from app.services import AskError, stream_overview

logger = logging.getLogger(__name__)

router = APIRouter()


def _line(event: dict) -> str:
    return json.dumps(event, ensure_ascii=False) + "\n"


@router.post("/overview/stream")
async def overview_stream(request: OverviewRequest):
    """
    Write an architecture overview from the file tree and key files.

    Events, one JSON object per line:
    - `{"type": "delta", "text": "..."}` (many)
    - `{"type": "done", "answer": "...", "model": "...", "stop_reason": "..."}`
      (`answer` is final: on a refusal it replaces the streamed text)
    - `{"type": "error", "status": 502, "message": "..."}` if it fails
    """
    files = [f.model_dump() for f in request.files]

    async def body() -> AsyncIterator[str]:
        try:
            async for event in stream_overview(request.project_name, request.language, request.tree, files):
                yield _line(event)
        except AskError as e:
            yield _line({"type": "error", "status": e.status_code, "message": e.message})
        except Exception as e:
            logger.error(f"Overview failed: {e}", exc_info=True)
            yield _line({"type": "error", "status": 500, "message": "Failed to write the overview."})

    return StreamingResponse(
        body(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
