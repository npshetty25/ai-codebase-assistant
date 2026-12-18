"""
Code search index: keyword search (BM25) over code chunks, one index per project.

Search runs in plain Python with no embedding model, so the service needs
about 150 MB of RAM. That's small enough for free hosting.

How a project is indexed:
- Each file is split into overlapping chunks (see chunker.py).
- Each chunk is broken into words. Identifiers are split the way people write
  them, so `getUserToken` and `get_user_token` both give get, user and token.
  The file path counts too.
- A question keeps only its meaningful words (common English words are
  dropped). A word also matches longer or shorter forms with the same start,
  at half weight: "auth" finds "authentication" and the other way round.

Stored state (see index_store.py: MongoDB when MONGO_URI is set, else JSON files):
    {"version": 3, "settings": {...},
     "files": {path: {"hash": sha256, "language": str,
                      "chunks": [{chunk_index, start_line, end_line, content}]}}}

Each file keeps the hash of the content it was indexed from, so an update only
re-chunks changed files and drops deleted ones. Updates never touch the copy
that searches use: they load the stored state, change it, save it and then
swap a freshly built search structure into the cache.
"""
import hashlib
import logging
import math
import re
import threading
from bisect import bisect_left
from collections import Counter, OrderedDict
from dataclasses import dataclass, field

from app.core import settings
from .chunker import chunk_code
from .index_store import get_store

logger = logging.getLogger(__name__)

INDEX_VERSION = 3

# BM25 parameters (the usual defaults)
K1 = 1.2
B = 0.75
# Matches through a shared prefix ("auth" ~ "authentication") count this much
PREFIX_WEIGHT = 0.5
MIN_PREFIX = 4
MAX_EXPANSIONS = 30
# Path words are repeated this often, so a file's name weighs more than one mention
PATH_BOOST = 2

_CACHE_SIZE = 16
_cache: "OrderedDict[str, SearchState]" = OrderedDict()
_cache_lock = threading.Lock()

_project_locks: dict[str, threading.Lock] = {}
_project_locks_guard = threading.Lock()

_SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]*|\d+")
_PARTS = re.compile(r"[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|\d+")

# Words that say nothing about which code is meant. Questions are full of
# them, and since code rarely contains them they would otherwise score high.
_STOPWORD_TEXT = (
    """
    a about above after again against all also am an and any are as at be because been
    before being below between both but by can could did do does doing done down during
    each few for from further get got had has have having he her here hers him his how i
    if in into is it its itself just me more most my no nor not now of off on once only
    or other our out over own please same she should show so some such tell than that the
    their them then there these they this those through to too under until up us use used
    using very was we were what when where which while who whom why will with would you
    your explain describe code codebase project file files work works working happen
    happens implemented implement handle handled handles find look see want need know
    give mean means way thing things like doesnt dont isnt
    """
)


class IndexOutOfDate(Exception):
    """The index can't be updated incrementally and must be rebuilt in full."""


# ─── Words ───────────────────────────────────────────────────


def _normalize(word: str) -> str:
    """Lowercase and drop a plural "s", so "tokens" and "token" match."""
    word = word.lower()
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        word = word[:-1]
    return word


# Normalized the same way as text, so "this" (-> "thi") is still dropped
STOPWORDS = frozenset(_normalize(w) for w in _STOPWORD_TEXT.split())


def tokenize(text: str) -> list[str]:
    """Words of a text. Identifiers give their parts, and multi-part ones also
    give the whole name: `getUserToken` -> get, user, token, getusertoken."""
    words: list[str] = []
    for ident in _IDENTIFIER.findall(text):
        parts = [p for p in _PARTS.findall(ident) if len(p) > 1 or p.isdigit()]
        words.extend(_normalize(p) for p in parts)
        if len(parts) > 1:
            words.append(_normalize(ident.replace("_", "")))
    return words


def query_terms(query: str) -> list[str]:
    """The meaningful words of a question, without repeats, in order."""
    seen: dict[str, None] = {}
    for word in tokenize(query):
        if word not in STOPWORDS and len(word) > 1:
            seen.setdefault(word, None)
    return list(seen)


# ─── Search structure ────────────────────────────────────────


@dataclass
class SearchState:
    """What a search needs: the stored state plus an inverted index over it."""

    files: dict[str, dict]
    settings: dict
    chunks: list[dict] = field(default_factory=list)  # each: chunk fields + path + language
    postings: dict[str, list[tuple[int, int]]] = field(default_factory=dict)  # word -> [(chunk, count)]
    lengths: list[int] = field(default_factory=list)
    vocabulary: list[str] = field(default_factory=list)  # sorted, for prefix lookups
    avg_length: float = 1.0
    rebuild_reason: str | None = None

    @classmethod
    def build(cls, stored: dict) -> "SearchState":
        state = cls(files=stored.get("files", {}), settings=stored.get("settings", {}))
        if stored.get("version") != INDEX_VERSION:
            state.rebuild_reason = "the index format changed"
        elif state.settings != index_settings():
            state.rebuild_reason = "the chunk or search settings changed"

        postings: dict[str, list[tuple[int, int]]] = {}
        for path in sorted(state.files):
            entry = state.files[path]
            path_words = tokenize(path) * PATH_BOOST
            for chunk in entry.get("chunks", []):
                i = len(state.chunks)
                state.chunks.append({**chunk, "path": path, "language": entry.get("language", "")})
                counts = Counter(tokenize(chunk["content"]) + path_words)
                state.lengths.append(sum(counts.values()))
                for word, n in counts.items():
                    postings.setdefault(word, []).append((i, n))
        state.postings = postings
        state.vocabulary = sorted(postings)
        state.avg_length = (sum(state.lengths) / len(state.lengths)) if state.lengths else 1.0
        return state

    def _expand(self, term: str) -> dict[str, float]:
        """The indexed words a query word matches, with their weights."""
        matches: dict[str, float] = {}
        if term in self.postings:
            matches[term] = 1.0
        if len(term) >= MIN_PREFIX:
            # Longer words starting with the term: "auth" -> "authentication"
            at = bisect_left(self.vocabulary, term)
            while at < len(self.vocabulary) and len(matches) < MAX_EXPANSIONS:
                word = self.vocabulary[at]
                if not word.startswith(term):
                    break
                matches.setdefault(word, PREFIX_WEIGHT)
                at += 1
            # Shorter words the term starts with: "authentication" -> "auth"
            for end in range(MIN_PREFIX, len(term)):
                if term[:end] in self.postings:
                    matches.setdefault(term[:end], PREFIX_WEIGHT)
        return matches

    def search(self, query: str, top_k: int) -> list[dict]:
        n = len(self.chunks)
        if n == 0 or top_k <= 0:
            return []
        scores: dict[int, float] = {}
        for term in query_terms(query):
            best: dict[int, float] = {}  # one query word counts once per chunk
            for word, weight in self._expand(term).items():
                docs = self.postings[word]
                idf = math.log(1 + (n - len(docs) + 0.5) / (len(docs) + 0.5))
                for i, count in docs:
                    norm = K1 * (1 - B + B * self.lengths[i] / self.avg_length)
                    s = weight * idf * count * (K1 + 1) / (count + norm)
                    if s > best.get(i, 0.0):
                        best[i] = s
            for i, s in best.items():
                scores[i] = scores.get(i, 0.0) + s

        ranked = sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))[:top_k]
        results = [self._result(i, s / (s + 8.0)) for i, s in ranked]  # 0..1 for display
        if len(results) < top_k:
            # Too few matches (a vague question): fill up with a starting point
            # so answers still see some code: READMEs first, then file openings
            shown = {i for i, _ in ranked}
            for i in self._overview_order():
                if len(results) >= top_k:
                    break
                if i not in shown:
                    results.append(self._result(i, 0.0))
        return results

    def _overview_order(self) -> list[int]:
        def rank(i: int):
            c = self.chunks[i]
            name = c["path"].rsplit("/", 1)[-1].lower()
            return (0 if name.startswith("readme") else 1, c["chunk_index"], c["path"].count("/"), c["path"])

        return sorted(range(len(self.chunks)), key=rank)

    def _result(self, i: int, score: float) -> dict:
        c = self.chunks[i]
        return {
            "path": c["path"],
            "content": c["content"],
            "score": round(score, 4),
            "chunk_index": c["chunk_index"],
            "start_line": c["start_line"],
            "end_line": c["end_line"],
            "language": c["language"],
        }


# ─── Helpers ─────────────────────────────────────────────────


def content_hash(content: str) -> str:
    """SHA-256 of a file's text (same as the Node server computes)."""
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def index_settings() -> dict:
    """Settings that change what is indexed: if any differ, rebuild."""
    return {
        "search": "bm25-1",
        "chunk_size": settings.CHUNK_SIZE,
        "chunk_overlap": settings.CHUNK_OVERLAP,
    }


def _check_id(project_id: str) -> str:
    """Project IDs are used as file names and keys: refuse anything path-like."""
    if not _SAFE_ID.match(project_id):
        raise ValueError(f"Invalid project id: {project_id!r}")
    return project_id


def _project_lock(project_id: str) -> threading.Lock:
    with _project_locks_guard:
        return _project_locks.setdefault(project_id, threading.Lock())


def _remember(project_id: str, state: SearchState) -> None:
    with _cache_lock:
        _cache[project_id] = state
        _cache.move_to_end(project_id)
        while len(_cache) > _CACHE_SIZE:
            _cache.popitem(last=False)


def _forget(project_id: str) -> None:
    with _cache_lock:
        _cache.pop(project_id, None)


def clear_cache() -> None:
    with _cache_lock:
        _cache.clear()


def _not_indexed(project_id: str) -> FileNotFoundError:
    return FileNotFoundError(f"Project '{project_id}' isn't indexed yet. Please run /embed first.")


def _read(project_id: str) -> dict | None:
    return get_store().load(project_id)


def _load(project_id: str) -> SearchState:
    """The project's search structure, from the cache when possible."""
    with _cache_lock:
        if project_id in _cache:
            _cache.move_to_end(project_id)
            return _cache[project_id]
    stored = _read(project_id)
    if stored is None:
        raise _not_indexed(project_id)
    state = SearchState.build(stored)
    _remember(project_id, state)
    return state


def _file_entry(f: dict) -> dict:
    chunks = chunk_code(content=f["content"], path=f["path"], language=f.get("language", "plaintext"))
    return {
        "hash": f.get("hash") or content_hash(f["content"]),
        "language": f.get("language", "plaintext"),
        # Files without any code (blank) are kept too, so they count as unchanged later
        "chunks": [
            {
                "chunk_index": c.chunk_index,
                "start_line": c.start_line,
                "end_line": c.end_line,
                "content": c.content,
            }
            for c in chunks
        ],
    }


def _count_chunks(files: dict[str, dict]) -> int:
    return sum(len(e.get("chunks", [])) for e in files.values())


# ─── Public API ──────────────────────────────────────────────


def plan_update(project_id: str, manifest: dict[str, str]) -> dict:
    """
    Compare the project's files ({path: content hash}) with what is indexed.

    Returns {"full", "reason", "added", "changed", "deleted", "unchanged"}.
    With full=True the whole project must be sent and rebuilt; all paths are
    then listed as added.
    """
    _check_id(project_id)
    stored = _read(project_id)
    if stored is None:
        reason = "the project isn't indexed yet"
        files = {}
    else:
        state = SearchState(files=stored.get("files", {}), settings=stored.get("settings", {}))
        files = state.files
        if stored.get("version") != INDEX_VERSION:
            reason = "the index format changed"
        elif state.settings != index_settings():
            reason = "the chunk or search settings changed"
        else:
            reason = None
    if reason:
        return {"full": True, "reason": reason, "added": sorted(manifest), "changed": [], "deleted": [], "unchanged": 0}

    added = sorted(p for p in manifest if p not in files)
    changed = sorted(p for p, h in manifest.items() if p in files and files[p]["hash"] != h)
    deleted = sorted(p for p in files if p not in manifest)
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
        previous = _read(project_id)
        removed = _count_chunks(previous.get("files", {})) if previous else 0

        entries = {f["path"]: _file_entry(f) for f in files}
        stored = {"version": INDEX_VERSION, "settings": index_settings(), "files": entries}
        get_store().replace(project_id, stored)
        state = SearchState.build(stored)
        _remember(project_id, state)

    total = len(state.chunks)
    logger.info(f"Rebuilt index for project {project_id}: {total} chunks from {len(files)} files")
    return {
        "full": True,
        "files_indexed": len(files),
        "files_removed": 0,
        "chunks_added": total,
        "chunks_removed": removed,
        "total_chunks": total,
    }


def update_index(project_id: str, files: list[dict], deleted: list[str]) -> dict:
    """
    Re-index only the given files (added or changed) and drop deleted ones.
    Raises FileNotFoundError if there is no index, IndexOutOfDate if it must
    be rebuilt in full instead.
    """
    with _project_lock(_check_id(project_id)):
        stored = _read(project_id)  # a fresh copy: searches keep using the cached one
        if stored is None:
            raise _not_indexed(project_id)
        current = SearchState.build(stored)
        if current.rebuild_reason:
            raise IndexOutOfDate(current.rebuild_reason)

        old = stored.get("files", {})
        replace = {f["path"] for f in files} | set(deleted)
        chunks_removed = sum(len(old[p].get("chunks", [])) for p in replace if p in old)
        files_removed = sum(1 for p in deleted if p in old)

        changed = {f["path"]: _file_entry(f) for f in files}
        gone = [p for p in deleted if p in old]
        new_files = {p: e for p, e in old.items() if p not in replace}
        new_files.update(changed)
        stored = {"version": INDEX_VERSION, "settings": index_settings(), "files": new_files}
        if changed or gone:
            get_store().apply(project_id, stored, changed, gone)
        state = SearchState.build(stored)
        _remember(project_id, state)

    added = _count_chunks(changed)
    logger.info(
        f"Updated index for project {project_id}: {len(files)} files re-indexed "
        f"(+{added} chunks), {files_removed} files removed (-{chunks_removed} chunks)"
    )
    return {
        "full": False,
        "files_indexed": len(files),
        "files_removed": files_removed,
        "chunks_added": added,
        "chunks_removed": chunks_removed,
        "total_chunks": len(state.chunks),
    }


def delete_index(project_id: str) -> bool:
    """Delete a project's index. Returns True if anything was removed."""
    with _project_lock(_check_id(project_id)):
        removed = get_store().delete(project_id)
        _forget(project_id)
        return removed


def search_code(project_id: str, query: str, top_k: int = 5) -> list[dict]:
    """The top-k code chunks for a question, best first, with scores from 0 to 1."""
    return _load(_check_id(project_id)).search(query, top_k)


def project_documents(project_id: str) -> dict[str, dict]:
    """The project's files as the index last saw them, rebuilt from chunks:
    {path: {"language": str, "lines": [str, ...]}}. Lines no chunk covers
    (blank stretches the chunker skips) come back empty, so line numbers
    match the original file. Raises FileNotFoundError without an index.
    """
    state = _load(_check_id(project_id))
    result = {}
    for path, entry in state.files.items():
        numbered: dict[int, str] = {}
        for chunk in entry.get("chunks", []):
            for offset, line in enumerate(chunk["content"].split("\n")):
                numbered[chunk["start_line"] + offset] = line
        last = max(numbered, default=0)
        result[path] = {
            "language": entry.get("language", ""),
            "lines": [numbered.get(n, "") for n in range(1, last + 1)],
        }
    return result
