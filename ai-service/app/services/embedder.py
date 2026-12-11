"""
Embedding Service.
Generates vector embeddings from code chunks using sentence-transformers.
Manages FAISS indexes for efficient similarity search per project.
"""
import json
import logging
import re
import threading
from collections import OrderedDict
from pathlib import Path
import numpy as np

from app.core import settings
from .chunker import CodeChunk

logger = logging.getLogger(__name__)

# Global model reference (loaded lazily)
_model = None
_embedding_dim: int = 0

# Recently used indexes kept in memory: project_id -> (index, metadata)
_INDEX_CACHE_SIZE = 16
_index_cache: "OrderedDict[str, tuple[object, list[dict]]]" = OrderedDict()
_cache_lock = threading.Lock()

_SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _get_model():
    """Lazy-load the sentence-transformer model."""
    global _model, _embedding_dim

    if _model is None:
        logger.info(f"Loading embedding model: {settings.EMBEDDING_MODEL}")
        from sentence_transformers import SentenceTransformer
        _model = SentenceTransformer(settings.EMBEDDING_MODEL)
        _embedding_dim = _model.get_sentence_embedding_dimension()
        logger.info(
            f"Model loaded. Embedding dimension: {_embedding_dim}"
        )

    return _model


def _get_faiss():
    """Import faiss lazily."""
    import faiss
    return faiss


def _check_id(project_id: str) -> str:
    """Project IDs are used as file names: refuse anything path-like."""
    if not _SAFE_ID.match(project_id):
        raise ValueError(f"Invalid project id: {project_id!r}")
    return project_id


def _index_path(project_id: str) -> Path:
    """Path to the FAISS index file for a given project."""
    return settings.FAISS_STORAGE_DIR / f"{_check_id(project_id)}.index"


def _metadata_path(project_id: str) -> Path:
    """Path to the metadata JSON file for a given project."""
    return settings.FAISS_STORAGE_DIR / f"{_check_id(project_id)}.meta.json"


def _forget(project_id: str) -> None:
    with _cache_lock:
        _index_cache.pop(project_id, None)


def _load_index(project_id: str) -> tuple[object, list[dict]]:
    """Load a project's index and metadata, using the in-memory cache."""
    with _cache_lock:
        if project_id in _index_cache:
            _index_cache.move_to_end(project_id)
            return _index_cache[project_id]

    index_file = _index_path(project_id)
    meta_file = _metadata_path(project_id)
    if not index_file.exists() or not meta_file.exists():
        raise FileNotFoundError(
            f"No embeddings found for project '{project_id}'. "
            "Please run /embed first."
        )

    index = _get_faiss().read_index(str(index_file))
    with open(meta_file, "r", encoding="utf-8") as f:
        metadata = json.load(f)

    with _cache_lock:
        _index_cache[project_id] = (index, metadata)
        _index_cache.move_to_end(project_id)
        while len(_index_cache) > _INDEX_CACHE_SIZE:
            _index_cache.popitem(last=False)
    return index, metadata


def delete_embeddings(project_id: str) -> bool:
    """Delete a project's index files. Returns True if anything was removed."""
    removed = False
    for path in (_index_path(project_id), _metadata_path(project_id)):
        if path.exists():
            path.unlink()
            removed = True
    _forget(project_id)
    return removed


def generate_embeddings(chunks: list[CodeChunk]) -> np.ndarray:
    """
    Generate embeddings for a list of code chunks.
    Returns a numpy array of shape (n_chunks, embedding_dim).
    """
    model = _get_model()

    # Prepare texts with context prefix for better code embedding
    texts = [
        f"[{chunk.language}] {chunk.path} (lines {chunk.start_line}-{chunk.end_line}):\n{chunk.content}"
        for chunk in chunks
    ]

    embeddings = model.encode(
        texts,
        show_progress_bar=False,
        normalize_embeddings=True,  # L2 normalization for cosine similarity
        batch_size=32,
    )

    return np.array(embeddings, dtype=np.float32)


def store_embeddings(
    project_id: str,
    chunks: list[CodeChunk],
    embeddings: np.ndarray,
) -> int:
    """
    Store embeddings in a FAISS index and save chunk metadata.
    Overwrites any existing index for this project.

    Returns the number of chunks stored.
    """
    faiss = _get_faiss()
    dim = embeddings.shape[1]

    # Create a flat L2 index (exact search, good for < 1M vectors)
    # For larger projects, consider IVF or HNSW indexes
    index = faiss.IndexFlatIP(dim)  # Inner Product = cosine sim for normalized vectors
    index.add(embeddings)

    # Save FAISS index
    faiss.write_index(index, str(_index_path(project_id)))

    # Save chunk metadata
    metadata = [
        {
            "path": chunk.path,
            "language": chunk.language,
            "chunk_index": chunk.chunk_index,
            "start_line": chunk.start_line,
            "end_line": chunk.end_line,
            "content": chunk.content,
        }
        for chunk in chunks
    ]

    with open(_metadata_path(project_id), "w", encoding="utf-8") as f:
        json.dump(metadata, f, ensure_ascii=False)

    _forget(project_id)  # next search loads the new index

    logger.info(
        f"Stored {len(chunks)} embeddings for project {project_id} "
        f"(dim={dim})"
    )

    return len(chunks)


def search_embeddings(
    project_id: str, query: str, top_k: int = 5
) -> list[dict]:
    """
    Semantic search over a project's embedded codebase.
    Returns the top-k most similar code chunks with scores.
    """
    index, metadata = _load_index(project_id)

    # Generate query embedding
    model = _get_model()
    query_embedding = model.encode(
        [query],
        normalize_embeddings=True,
    )
    query_vec = np.array(query_embedding, dtype=np.float32)

    # Search
    k = min(top_k, index.ntotal)
    if k <= 0:
        return []
    scores, indices = index.search(query_vec, k)

    results = []
    for i, (score, idx) in enumerate(zip(scores[0], indices[0])):
        if idx < 0 or idx >= len(metadata):
            continue
        meta = metadata[idx]
        results.append(
            {
                "path": meta["path"],
                "content": meta["content"],
                "score": float(score),
                "chunk_index": meta["chunk_index"],
                "start_line": meta["start_line"],
                "end_line": meta["end_line"],
                "language": meta["language"],
            }
        )

    return results
