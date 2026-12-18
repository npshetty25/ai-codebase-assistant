"""
/embed endpoints (the name is historical: indexing is keyword search now).
Break code into chunks and keep them in a per-project search index.

- POST /embed          rebuild the whole index from all files
- POST /embed/plan     compare file hashes with the index: what changed?
- POST /embed/update   re-index only added/changed files, drop deleted ones
- DELETE /embed/{id}   delete the index
"""
import logging

from fastapi import APIRouter, HTTPException

from app.models import (
    EmbedPlanRequest,
    EmbedPlanResponse,
    EmbedRequest,
    EmbedResponse,
    EmbedUpdateRequest,
)
from app.services import (
    IndexOutOfDate,
    delete_index,
    plan_update,
    rebuild_index,
    update_index,
)

logger = logging.getLogger(__name__)

router = APIRouter()


def _response(project_id: str, result: dict) -> EmbedResponse:
    if result["full"]:
        message = (
            f"Indexed {result['files_indexed']} files "
            f"({result['total_chunks']} chunks)."
        )
    elif result["files_indexed"] == 0 and result["files_removed"] == 0:
        message = f"Index already up to date ({result['total_chunks']} chunks)."
    else:
        message = (
            f"Re-indexed {result['files_indexed']} changed files and removed "
            f"{result['files_removed']} deleted files "
            f"({result['total_chunks']} chunks in the index)."
        )
    return EmbedResponse(
        projectId=project_id,
        message=message,
        full=result["full"],
        filesIndexed=result["files_indexed"],
        filesRemoved=result["files_removed"],
        chunksAdded=result["chunks_added"],
        chunksRemoved=result["chunks_removed"],
        totalChunks=result["total_chunks"],
        chunksProcessed=result["total_chunks"],
    )


def _files(files) -> list[dict]:
    return [f.model_dump() for f in files]


@router.post("/embed", response_model=EmbedResponse)
def embed(request: EmbedRequest):
    """
    Rebuild a project's index from all of its files.

    - **projectId**: Unique project identifier (used as index key)
    - **files**: Every source file of the project
    """
    if not request.files:
        raise HTTPException(status_code=400, detail="No files provided for embedding.")
    try:
        result = rebuild_index(request.project_id, _files(request.files))
    except Exception as e:
        logger.error(f"Embedding failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Embedding failed: {e}")

    if result["total_chunks"] == 0:
        # The (empty) index stays: later updates can add code to it
        raise HTTPException(status_code=400, detail="No valid code chunks could be extracted.")
    return _response(request.project_id, result)


@router.post("/embed/plan", response_model=EmbedPlanResponse)
def embed_plan(request: EmbedPlanRequest):
    """Tell the caller which files changed since the index was built."""
    manifest = {f.path: f.hash for f in request.files}
    if len(manifest) != len(request.files):
        raise HTTPException(status_code=400, detail="Duplicate file paths in the manifest.")
    try:
        return plan_update(request.project_id, manifest)
    except Exception as e:
        logger.error(f"Embed plan failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Embed plan failed: {e}")


@router.post("/embed/update", response_model=EmbedResponse)
def embed_update(request: EmbedUpdateRequest):
    """
    Re-index only the given files and remove deleted ones.

    404 if the project has no index, 409 if the index must be rebuilt with
    POST /embed (older format, or the chunk or search settings changed).
    """
    paths = [f.path for f in request.files]
    if len(set(paths)) != len(paths) or set(paths) & set(request.deleted):
        raise HTTPException(status_code=400, detail="Each path may appear only once.")
    try:
        result = update_index(request.project_id, _files(request.files), request.deleted)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except IndexOutOfDate as e:
        raise HTTPException(status_code=409, detail=f"Full re-index needed: {e}.")
    except Exception as e:
        logger.error(f"Embed update failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Embed update failed: {e}")
    return _response(request.project_id, result)


@router.delete("/embed/{project_id}")
async def delete_embed(project_id: str):
    """Delete a project's search index. Deleting a missing index is not an error."""
    try:
        removed = delete_index(project_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"projectId": project_id, "deleted": removed}
