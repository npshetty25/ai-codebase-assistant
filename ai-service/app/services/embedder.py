"""
Embedding Service.
Generates vector embeddings from code chunks using sentence-transformers and
keeps one FAISS index per project, updated incrementally.

Index format (version 2), two files per project in FAISS_STORAGE_DIR:
- <id>.index      faiss.IndexIDMap2(IndexFlatIP): normalized vectors keyed by chunk id
- <id>.meta.json  {"version": 2, "settings": {...}, "next_id": int,
                   "files":  {path: {"hash": sha256, "ids": [chunk ids]}},
                   "chunks": {"<id>": {path, language, chunk_index, start_line, end_line, content}}}

Each indexed file remembers the hash of the content it was indexed from, so an
update only re-embeds files whose hash changed and drops chunks of deleted
files. Version 1 indexes (a plain list of chunks) still answer searches, and
are rebuilt in full on the next update.

Updates never modify the index that searches are using: they load a fresh
copy from disk, change it, write it atomically and then swap it into the cache.
"""
import hashlib
import json
import logging
import os
import re
import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from app.core import settings
from .chunker import CodeChunk, chunk_code

logger = logging.getLogger(__name__)

INDEX_VERSION = 2

# Global model reference (loaded lazily)
_model = None

# Recently used indexes kept in memory: project_id -> IndexState
_INDEX_CACHE_SIZE = 16
_index_cache: "OrderedDict[str, IndexState]" = OrderedDict()
_cache_lock = threading.Lock()

# One writer per project at a time
_project_locks: dict[str, threading.Lock] = {}
_project_locks_guard = threading.Lock()

_SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


class IndexOutOfDate(Exception):
    """The index can't be updated incrementally and must be rebuilt in full."""


@dataclass
class IndexState:
    index: object
    chunks: dict[int, dict]
    files: dict[str, dict] = field(default_factory=dict)
    next_id: int = 0
    settings: dict = field(default_factory=dict)
    # Why an incremental update isn't possible (None if it is)
    rebuild_reason: str | None = None


def _get_model():
    """Lazy-load the sentence-transformer model."""
    global _model
    if _model is None:
        logger.info(f"Loading embedding model: {settings.EMBEDDING_MODEL}")
        from sentence_transformers import SentenceTransformer
        _model = SentenceTransformer(settings.EMBEDDING_MODEL)
        logger.info(f"Model loaded. Embedding dimension: {_model.get_sentence_embedding_dimension()}")
    return _model


def _get_faiss():
    """Import faiss lazily."""
    import faiss
    return faiss


def content_hash(content: str) -> str:
    """SHA-256 of a file's text (same as the Node server computes)."""
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def index_settings() -> dict:
    """Settings that change what the vectors mean: if any differ, rebuild."""
    return {
        "model": settings.EMBEDDING_MODEL,
        "chunk_size": settings.CHUNK_SIZE,
        "chunk_overlap": settings.CHUNK_OVERLAP,
    }


def _check_id(project_id: str) -> str:
    """Project IDs are used as file names: refuse anything path-like."""
    if not _SAFE_ID.match(project_id):
        raise ValueError(f"Invalid project id: {project_id!r}")
    return project_id


def _index_path(project_id: str) -> Path:
    return settings.FAISS_STORAGE_DIR / f"{_check_id(project_id)}.index"


def _metadata_path(project_id: str) -> Path:
    return settings.FAISS_STORAGE_DIR / f"{_check_id(project_id)}.meta.json"


def _project_lock(project_id: str) -> threading.Lock:
    with _project_locks_guard:
        return _project_locks.setdefault(project_id, threading.Lock())


def _forget(project_id: str) -> None:
    with _cache_lock:
        _index_cache.pop(project_id, None)


def _remember(project_id: str, state: IndexState) -> None:
    with _cache_lock:
        _index_cache[project_id] = state
        _index_cache.move_to_end(project_id)
        while len(_index_cache) > _INDEX_CACHE_SIZE:
            _index_cache.popitem(last=False)


def _read_state(project_id: str) -> IndexState:
    """Load a project's index from disk (no cache). Raises FileNotFoundError."""
    index_file = _index_path(project_id)
    meta_file = _metadata_path(project_id)
    if not index_file.exists() or not meta_file.exists():
        raise FileNotFoundError(
            f"No embeddings found for project '{project_id}'. Please run /embed first."
        )

    index = _get_faiss().read_index(str(index_file))
    with open(meta_file, "r", encoding="utf-8") as f:
        meta = json.load(f)

    if isinstance(meta, list):
        # Version 1: chunks in insertion order, ids are positions, no hashes
        return IndexState(
            index=index,
            chunks={i: m for i, m in enumerate(meta)},
            next_id=len(meta),
            rebuild_reason="the index was built by an older version",
        )

    state = IndexState(
        index=index,
        chunks={int(k): v for k, v in meta.get("chunks", {}).items()},
        files=meta.get("files", {}),
        next_id=int(meta.get("next_id", 0)),
        settings=meta.get("settings", {}),
    )
    if meta.get("version") != INDEX_VERSION:
        state.rebuild_reason = "the index format changed"
    elif index.ntotal != len(state.chunks):
        state.rebuild_reason = "the index files don't match each other"
    elif state.settings != index_settings():
        state.rebuild_reason = "the embedding model or chunk settings changed"
    return state


def _load_state(project_id: str) -> IndexState:
    """Load a project's index for searching, using the in-memory cache."""
    with _cache_lock:
        if project_id in _index_cache:
            _index_cache.move_to_end(project_id)
            return _index_cache[project_id]
    state = _read_state(project_id)
    _remember(project_id, state)
    return state


def _write_atomic(path: Path, write) -> None:
    tmp = path.with_name(path.name + ".tmp")
    write(str(tmp))
    os.replace(tmp, path)


def _save_state(project_id: str, state: IndexState) -> None:
    """Write both files atomically, then make searches use the new state."""
    faiss = _get_faiss()
    meta = {
        "version": INDEX_VERSION,
        "settings": state.settings,
        "next_id": state.next_id,
        "files": state.files,
        "chunks": {str(k): v for k, v in state.chunks.items()},
    }

    def write_meta(p: str) -> None:
        with open(p, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False)

    _write_atomic(_index_path(project_id), lambda p: faiss.write_index(state.index, p))
    _write_atomic(_metadata_path(project_id), write_meta)
    _remember(project_id, state)


def _embedding_dim() -> int:
    return int(_get_model().get_sentence_embedding_dimension())


def _new_index(dim: int):
    faiss = _get_faiss()
    return faiss.IndexIDMap2(faiss.IndexFlatIP(dim))  # inner product = cosine on normalized vectors


def delete_embeddings(project_id: str) -> bool:
    """Delete a project's index files. Returns True if anything was removed."""
    with _project_lock(_check_id(project_id)):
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
    # Prefix with language and location: it helps the model place the code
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


def _chunk_meta(chunk: CodeChunk) -> dict:
    return {
        "path": chunk.path,
        "language": chunk.language,
        "chunk_index": chunk.chunk_index,
        "start_line": chunk.start_line,
        "end_line": chunk.end_line,
        "content": chunk.content,
    }


def _add_files(state: IndexState, files: list[dict]) -> int:
    """Chunk, embed and add files to the state. Returns the number of chunks added."""
    per_file: list[tuple[dict, list[CodeChunk]]] = []
    all_chunks: list[CodeChunk] = []
    for f in files:
        chunks = chunk_code(content=f["content"], path=f["path"], language=f.get("language", "plaintext"))
        per_file.append((f, chunks))
        all_chunks.extend(chunks)

    ids: list[int] = []
    for f, chunks in per_file:
        file_ids = list(range(state.next_id, state.next_id + len(chunks)))
        state.next_id += len(chunks)
        for chunk_id, chunk in zip(file_ids, chunks):
            state.chunks[chunk_id] = _chunk_meta(chunk)
        ids.extend(file_ids)
        # Files without any code (blank) are remembered too, so they count as unchanged later
        state.files[f["path"]] = {"hash": f.get("hash") or content_hash(f["content"]), "ids": file_ids}

    if all_chunks:
        vectors = generate_embeddings(all_chunks)
        state.index.add_with_ids(vectors, np.array(ids, dtype=np.int64))
    return len(all_chunks)


def plan_update(project_id: str, manifest: dict[str, str]) -> dict:
    """
    Compare the project's files ({path: content hash}) with what is indexed.

    Returns {"full", "reason", "added", "changed", "deleted", "unchanged"}.
    With full=True the whole project must be sent and rebuilt; all paths are
    then listed as added.
    """
    _check_id(project_id)
    try:
        state = _read_state(project_id)
    except FileNotFoundError:
        state = None

    reason = "the project isn't indexed yet" if state is None else state.rebuild_reason
    if reason:
        return {"full": True, "reason": reason, "added": sorted(manifest), "changed": [], "deleted": [], "unchanged": 0}

    added = sorted(p for p in manifest if p not in state.files)
    changed = sorted(p for p, h in manifest.items() if p in state.files and state.files[p]["hash"] != h)
    deleted = sorted(p for p in state.files if p not in manifest)
    return {
        "full": False,
        "reason": None,
        "added": added,
        "changed": changed,
        "deleted": deleted,
        "unchanged": len(manifest) - len(added) - len(changed),
    }


def rebuild_index(project_id: str, files: list[dict]) -> dict:
    """Build a project's index from scratch from all of its files."""
    with _project_lock(_check_id(project_id)):
        try:
            previous = _read_state(project_id).index.ntotal
        except FileNotFoundError:
            previous = 0

        state = IndexState(index=_new_index(_embedding_dim()), chunks={}, settings=index_settings())
        added = _add_files(state, files)
        _save_state(project_id, state)

    logger.info(f"Rebuilt index for project {project_id}: {added} chunks from {len(files)} files")
    return {
        "full": True,
        "files_indexed": len(files),
        "files_removed": 0,
        "chunks_added": added,
        "chunks_removed": int(previous),
        "total_chunks": int(state.index.ntotal),
    }


def update_index(project_id: str, files: list[dict], deleted: list[str]) -> dict:
    """
    Re-embed only the given files (added or changed) and drop deleted ones.
    Raises FileNotFoundError if there is no index, IndexOutOfDate if it must
    be rebuilt in full instead.
    """
    with _project_lock(_check_id(project_id)):
        state = _read_state(project_id)  # a fresh copy: searches keep using the cached one
        if state.rebuild_reason:
            raise IndexOutOfDate(state.rebuild_reason)

        replace = {f["path"] for f in files} | set(deleted)
        old_ids = [i for p in replace if p in state.files for i in state.files[p]["ids"]]
        removed_files = sum(1 for p in deleted if p in state.files)
        if old_ids:
            state.index.remove_ids(np.array(old_ids, dtype=np.int64))
            for i in old_ids:
                state.chunks.pop(i, None)
        for p in replace:
            state.files.pop(p, None)

        added = _add_files(state, files)
        if files or removed_files:
            _save_state(project_id, state)

    logger.info(
        f"Updated index for project {project_id}: {len(files)} files re-embedded "
        f"(+{added} chunks), {removed_files} files removed (-{len(old_ids)} chunks)"
    )
    return {
        "full": False,
        "files_indexed": len(files),
        "files_removed": removed_files,
        "chunks_added": added,
        "chunks_removed": len(old_ids),
        "total_chunks": int(state.index.ntotal),
    }


def search_embeddings(project_id: str, query: str, top_k: int = 5) -> list[dict]:
    """
    Semantic search over a project's embedded codebase.
    Returns the top-k most similar code chunks with scores.
    """
    state = _load_state(_check_id(project_id))
    k = min(top_k, state.index.ntotal)
    if k <= 0:
        return []

    query_vec = np.array(
        _get_model().encode([query], normalize_embeddings=True), dtype=np.float32
    )
    scores, ids = state.index.search(query_vec, k)

    results = []
    for score, chunk_id in zip(scores[0], ids[0]):
        meta = state.chunks.get(int(chunk_id))
        if chunk_id < 0 or meta is None:
            continue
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


def project_documents(project_id: str) -> dict[str, dict]:
    """The project's files as the index last saw them, rebuilt from chunks:
    {path: {"language": str, "lines": [str, ...]}}. Lines no chunk covers
    (blank stretches the chunker skips) come back empty, so line numbers
    match the original file. Raises FileNotFoundError without an index.
    """
    state = _load_state(_check_id(project_id))
    docs: dict[str, dict] = {}
    for meta in state.chunks.values():
        doc = docs.setdefault(meta["path"], {"language": meta.get("language", ""), "lines": {}})
        for offset, line in enumerate(meta["content"].split("\n")):
            doc["lines"][meta["start_line"] + offset] = line
    # Files with no chunks (blank) are listed too, as empty files
    for path in state.files:
        docs.setdefault(path, {"language": "", "lines": {}})

    result = {}
    for path, doc in docs.items():
        numbered = doc["lines"]
        last = max(numbered, default=0)
        result[path] = {
            "language": doc["language"],
            "lines": [numbered.get(n, "") for n in range(1, last + 1)],
        }
    return result
