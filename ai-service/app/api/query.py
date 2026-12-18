"""
/query endpoint.
Keyword search (BM25) over a project's indexed code.
"""
import logging
from fastapi import APIRouter, HTTPException
from app.models import QueryRequest, QueryResponse, QueryResult
from app.services import search_code

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/query", response_model=QueryResponse)
def query(request: QueryRequest):
    """
    Search a project's indexed code.

    - **projectId**: The project to search in
    - **query**: A question or code terms
    - **topK**: Number of results to return (1-20, default 5)
    """
    try:
        results = search_code(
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
            detail=f"Search failed: {str(e)}",
        )
