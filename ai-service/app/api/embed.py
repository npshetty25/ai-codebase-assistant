"""
/embed endpoint.
Breaks code into chunks, generates embeddings, and stores them in FAISS.
"""
import logging
from fastapi import APIRouter, HTTPException
from app.models import EmbedRequest, EmbedResponse
from app.services import (
    chunk_code,
    generate_embeddings,
    store_embeddings,
    delete_embeddings,
)

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/embed", response_model=EmbedResponse)
def embed(request: EmbedRequest):
    """
    Chunk code files, generate embeddings, and store in FAISS index.

    - **projectId**: Unique project identifier (used as index key)
    - **files**: List of source code files to embed
    """
    try:
        if not request.files:
            raise HTTPException(
                status_code=400,
                detail="No files provided for embedding.",
            )

        # 1. Chunk all files
        all_chunks = []
        for f in request.files:
            chunks = chunk_code(
                content=f.content,
                path=f.path,
                language=f.language,
            )
            all_chunks.extend(chunks)

        if not all_chunks:
            raise HTTPException(
                status_code=400,
                detail="No valid code chunks could be extracted.",
            )

        logger.info(
            f"Generated {len(all_chunks)} chunks from "
            f"{len(request.files)} files for project {request.project_id}"
        )

        # 2. Generate embeddings
        embeddings = generate_embeddings(all_chunks)

        # 3. Store in FAISS
        stored = store_embeddings(
            project_id=request.project_id,
            chunks=all_chunks,
            embeddings=embeddings,
        )

        return EmbedResponse(
            chunksProcessed=stored,
            projectId=request.project_id,
            message=f"Successfully embedded {stored} chunks from {len(request.files)} files.",
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Embedding failed: {e}", exc_info=True)
        raise HTTPException(
            status_code=500,
            detail=f"Embedding failed: {str(e)}",
        )


@router.delete("/embed/{project_id}")
async def delete_embed(project_id: str):
    """Delete a project's vector index. Deleting a missing index is not an error."""
    try:
        removed = delete_embeddings(project_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"projectId": project_id, "deleted": removed}
