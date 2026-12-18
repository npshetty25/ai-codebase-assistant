"""
Where search indexes are kept.

- MongoStore, when MONGO_URI is set: the index survives restarts on hosts with
  no lasting disk (free Render web services, for example). One document per
  indexed file, so a big project never hits MongoDB's 16 MB document limit.
- FileStore otherwise: one JSON file per project in INDEX_STORAGE_DIR
  (local development and tests).

Both hold the state described in search_index.py:
    {"version": int, "settings": dict, "files": {path: {"hash", "language", "chunks"}}}
"""
import json
import logging
import os
import threading
from datetime import datetime, timezone
from pathlib import Path

from app.core import settings

logger = logging.getLogger(__name__)


class FileStore:
    """One JSON file per project."""

    def __init__(self, directory: Path):
        self.directory = Path(directory)

    def _path(self, project_id: str) -> Path:
        return self.directory / f"{project_id}.json"

    def load(self, project_id: str) -> dict | None:
        path = self._path(project_id)
        if not path.exists():
            return None
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)

    def replace(self, project_id: str, state: dict) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)
        path = self._path(project_id)
        tmp = path.with_name(path.name + ".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False)
        os.replace(tmp, path)  # atomic: a crash never leaves half a file

    def apply(self, project_id: str, state: dict, changed: dict, deleted: list[str]) -> None:
        # A file is rewritten whole anyway
        self.replace(project_id, state)

    def delete(self, project_id: str) -> bool:
        path = self._path(project_id)
        if path.exists():
            path.unlink()
            return True
        return False


class MongoStore:
    """Collections `search_indexes` ({_id: project, version, settings}) and
    `search_index_files` ({project, path, hash, language, chunks})."""

    def __init__(self, uri: str):
        from pymongo import ASCENDING, MongoClient

        self.client = MongoClient(uri, serverSelectionTimeoutMS=10_000, appname="ai-service")
        db = self.client.get_default_database(default="ai-codebase-assistant")
        self.meta = db["search_indexes"]
        self.files = db["search_index_files"]
        self.files.create_index([("project", ASCENDING), ("path", ASCENDING)], unique=True)

    def load(self, project_id: str) -> dict | None:
        meta = self.meta.find_one({"_id": project_id})
        if meta is None:
            return None
        files = {
            doc["path"]: {"hash": doc["hash"], "language": doc.get("language", ""), "chunks": doc.get("chunks", [])}
            for doc in self.files.find({"project": project_id}, {"_id": 0, "project": 0})
        }
        return {"version": meta.get("version"), "settings": meta.get("settings", {}), "files": files}

    def _doc(self, project_id: str, path: str, entry: dict) -> dict:
        return {"project": project_id, "path": path, **entry}

    def _write_meta(self, project_id: str, state: dict) -> None:
        self.meta.replace_one(
            {"_id": project_id},
            {"version": state["version"], "settings": state["settings"], "updatedAt": datetime.now(timezone.utc)},
            upsert=True,
        )

    def replace(self, project_id: str, state: dict) -> None:
        # The meta document goes last: without it the project counts as not indexed
        self.meta.delete_one({"_id": project_id})
        self.files.delete_many({"project": project_id})
        docs = [self._doc(project_id, p, e) for p, e in state["files"].items()]
        if docs:
            self.files.insert_many(docs, ordered=False)
        self._write_meta(project_id, state)

    def apply(self, project_id: str, state: dict, changed: dict, deleted: list[str]) -> None:
        from pymongo import ReplaceOne

        ops = [
            ReplaceOne({"project": project_id, "path": p}, self._doc(project_id, p, e), upsert=True)
            for p, e in changed.items()
        ]
        if ops:
            self.files.bulk_write(ops, ordered=False)
        if deleted:
            self.files.delete_many({"project": project_id, "path": {"$in": deleted}})
        self._write_meta(project_id, state)

    def delete(self, project_id: str) -> bool:
        found = self.meta.delete_one({"_id": project_id}).deleted_count > 0
        found = self.files.delete_many({"project": project_id}).deleted_count > 0 or found
        return found


_store = None
_store_lock = threading.Lock()


def get_store():
    """The configured store, created on first use."""
    global _store
    with _store_lock:
        if _store is None:
            if settings.MONGO_URI:
                _store = MongoStore(settings.MONGO_URI)
                logger.info("Search indexes are stored in MongoDB")
            else:
                _store = FileStore(settings.INDEX_STORAGE_DIR)
                logger.info(f"Search indexes are stored in {settings.INDEX_STORAGE_DIR}")
        return _store


def set_store(store) -> None:
    """Use another store (tests)."""
    global _store
    with _store_lock:
        _store = store
