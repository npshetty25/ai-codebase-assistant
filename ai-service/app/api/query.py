"""
/query endpoint.
Performs semantic search over embedded codebase using FAISS.
"""
import logging
from fastapi import APIRouter, HTTPException
from app.models import QueryRequest, QueryResponse, QueryResult
from app.services import search_embeddings

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/query", response_model=QueryResponse)
def query(request: QueryRequest):
    """
    Semantic search over a project's embedded codebase.

    - **projectId**: The project to search in
    - **query**: Natural language query
    - **topK**: Number of results to return (1-20, default 5)
    """
    try:
        results = search_embeddings(
            project_id=request.project_id,
            query=request.query,
            top_k=request.top_k,
        )

        return QueryResponse(
            results=[
                QueryResult(
                    path=r["path"],
                    content=r["content"],
                    score=r["score"],
                    chunk_index=r["chunk_index"],
                    start_line=r["start_line"],
                    end_line=r["end_line"],
                    language=r["language"],
                )
                for r in results
            ],
            query=request.query,
            project_id=request.project_id,
        )

    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error(f"Query failed: {e}", exc_info=True)
        raise HTTPException(
            status_code=500,
            detail=f"Semantic search failed: {str(e)}",
        )
