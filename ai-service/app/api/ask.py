"""
/ask endpoint.
Answers a question about a project's code with Claude, using the project's
embedded chunks as context.
"""
import logging
from fastapi import APIRouter, HTTPException
from app.models import AskRequest, AskResponse, AskSource
from app.services import ask_question, AskError

logger = logging.getLogger(__name__)

router = APIRouter()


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
        raise HTTPException(
            status_code=404,
            detail="This project has no embeddings yet. Generate embeddings first.",
        )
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
