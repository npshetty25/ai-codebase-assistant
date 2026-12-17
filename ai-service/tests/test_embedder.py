"""Incremental re-indexing, with real FAISS and a small fake embedding model."""
import hashlib
import json

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.core import settings
from app.main import app
from app.services import embedder

DIM = 16


class FakeModel:
    """Turns each text into a fixed unit vector made from its hash."""

    def __init__(self):
        self.encoded: list[str] = []

    def get_sentence_embedding_dimension(self):
        return DIM

    def encode(self, texts, **kwargs):
        self.encoded.extend(texts)
        rows = []
        for t in texts:
            seed = int(hashlib.sha256(t.encode()).hexdigest()[:8], 16)
            v = np.random.default_rng(seed).standard_normal(DIM)
            rows.append(v / np.linalg.norm(v))
        return np.array(rows, dtype=np.float32)


@pytest.fixture
def model(monkeypatch, tmp_path):
    fake = FakeModel()
    monkeypatch.setattr(embedder, "_get_model", lambda: fake)
    monkeypatch.setattr(settings, "FAISS_STORAGE_DIR", tmp_path)
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    embedder._index_cache.clear()
    yield fake
    embedder._index_cache.clear()


def code(name: str, lines: int = 10) -> str:
    return "\n".join(f"def {name}_{i}(): return {i}" for i in range(lines))


def file(path: str, content: str) -> dict:
    return {"path": path, "content": content, "language": "python"}


def manifest(files: list[dict]) -> dict:
    return {f["path"]: embedder.content_hash(f["content"]) for f in files}


def paths_in(results) -> set[str]:
    return {r["path"] for r in results}


def search_all(project_id: str) -> list[dict]:
    return embedder.search_embeddings(project_id, "anything", top_k=1000)


FILES = [file("a.py", code("alpha")), file("b.py", code("beta")), file("c.py", code("gamma", 100))]


def test_content_hash_is_sha256_hex():
    assert embedder.content_hash("hi") == hashlib.sha256(b"hi").hexdigest()


def test_plan_without_index_is_full(model):
    plan = embedder.plan_update("p1", manifest(FILES))
    assert plan["full"] is True
    assert plan["added"] == ["a.py", "b.py", "c.py"]


def test_plan_after_rebuild_has_nothing_to_do(model):
    result = embedder.rebuild_index("p1", FILES)
    assert result["full"] is True
    assert result["total_chunks"] == 1 + 1 + 3  # c.py: 100 lines -> 3 chunks
    plan = embedder.plan_update("p1", manifest(FILES))
    assert plan == {"full": False, "reason": None, "added": [], "changed": [], "deleted": [], "unchanged": 3}


def test_plan_finds_added_changed_and_deleted(model):
    embedder.rebuild_index("p1", FILES)
    now = [file("a.py", code("alpha")), file("b.py", code("beta2")), file("d.py", code("delta"))]
    plan = embedder.plan_update("p1", manifest(now))
    assert plan["full"] is False
    assert (plan["added"], plan["changed"], plan["deleted"], plan["unchanged"]) == (
        ["d.py"], ["b.py"], ["c.py"], 1,
    )


def test_update_embeds_only_changed_files(model):
    embedder.rebuild_index("p1", FILES)
    model.encoded.clear()

    result = embedder.update_index(
        "p1", [file("b.py", code("beta2")), file("d.py", code("delta"))], deleted=["c.py"]
    )
    assert result == {
        "full": False, "files_indexed": 2, "files_removed": 1,
        "chunks_added": 2, "chunks_removed": 1 + 3, "total_chunks": 3,
    }
    # Only the two new files went through the model
    assert len(model.encoded) == 2
    assert all(t.startswith("[python] b.py") or t.startswith("[python] d.py") for t in model.encoded)

    results = search_all("p1")
    assert paths_in(results) == {"a.py", "b.py", "d.py"}
    b = next(r for r in results if r["path"] == "b.py")
    assert "beta2_0" in b["content"]
    assert not any("beta_0" in r["content"] for r in results)


def test_update_is_seen_by_searches_and_survives_reload(model):
    embedder.rebuild_index("p1", FILES)
    search_all("p1")  # cache the old index
    embedder.update_index("p1", [], deleted=["a.py"])
    assert "a.py" not in paths_in(search_all("p1"))

    embedder._index_cache.clear()  # as after a restart
    assert paths_in(search_all("p1")) == {"b.py", "c.py"}
    plan = embedder.plan_update("p1", manifest(FILES[1:]))
    assert (plan["full"], plan["unchanged"]) == (False, 2)


def test_ids_stay_unique_after_updates(model):
    embedder.rebuild_index("p1", FILES)
    for n in range(3):
        embedder.update_index("p1", [file("a.py", code(f"alpha{n}"))], deleted=[])
    meta = json.loads((settings.FAISS_STORAGE_DIR / "p1.meta.json").read_text())
    ids = [i for f in meta["files"].values() for i in f["ids"]]
    assert len(ids) == len(set(ids)) == len(meta["chunks"]) == 5
    assert meta["next_id"] == 5 + 3


def test_blank_files_count_as_indexed(model):
    files = FILES + [file("empty.py", "\n\n")]
    embedder.rebuild_index("p1", files)
    plan = embedder.plan_update("p1", manifest(files))
    assert plan["added"] == [] and plan["unchanged"] == 4


def test_settings_change_forces_full_rebuild(model, monkeypatch):
    embedder.rebuild_index("p1", FILES)
    monkeypatch.setattr(settings, "CHUNK_SIZE", 20)
    plan = embedder.plan_update("p1", manifest(FILES))
    assert plan["full"] is True and "chunk settings" in plan["reason"]
    with pytest.raises(embedder.IndexOutOfDate):
        embedder.update_index("p1", [], deleted=["a.py"])


def test_update_without_index_raises(model):
    with pytest.raises(FileNotFoundError):
        embedder.update_index("nothing", [], deleted=[])


def test_old_format_is_searchable_but_rebuilt(model):
    # Version 1: plain IndexFlatIP and a list of chunks
    import faiss

    chunks = [{"path": "old.py", "language": "python", "chunk_index": 0,
               "start_line": 1, "end_line": 3, "content": "x = 1"}]
    index = faiss.IndexFlatIP(DIM)
    index.add(model.encode(["x = 1"]))
    faiss.write_index(index, str(settings.FAISS_STORAGE_DIR / "old1.index"))
    (settings.FAISS_STORAGE_DIR / "old1.meta.json").write_text(json.dumps(chunks))

    assert paths_in(search_all("old1")) == {"old.py"}
    plan = embedder.plan_update("old1", {"old.py": embedder.content_hash("x = 1")})
    assert plan["full"] is True and "older version" in plan["reason"]
    with pytest.raises(embedder.IndexOutOfDate):
        embedder.update_index("old1", [], deleted=[])

    embedder.rebuild_index("old1", [file("old.py", "x = 1")])
    assert embedder.plan_update("old1", {"old.py": embedder.content_hash("x = 1")})["full"] is False


def test_mismatched_files_force_rebuild(model):
    embedder.rebuild_index("p1", FILES)
    meta_path = settings.FAISS_STORAGE_DIR / "p1.meta.json"
    meta = json.loads(meta_path.read_text())
    meta["chunks"].popitem()
    meta_path.write_text(json.dumps(meta))
    assert embedder.plan_update("p1", manifest(FILES))["full"] is True


def test_delete_removes_files_and_cache(model):
    embedder.rebuild_index("p1", FILES)
    search_all("p1")
    assert embedder.delete_embeddings("p1") is True
    assert not list(settings.FAISS_STORAGE_DIR.glob("p1.*"))
    with pytest.raises(FileNotFoundError):
        search_all("p1")


# ─── API ──────────────────────────────────────────────────────


client = TestClient(app)


def manifest_body(files):
    return [{"path": p, "hash": h} for p, h in manifest(files).items()]


def test_api_plan_update_round_trip(model):
    r = client.post("/embed", json={"projectId": "p2", "files": FILES})
    assert r.status_code == 200
    body = r.json()
    assert (body["full"], body["totalChunks"], body["chunksProcessed"]) == (True, 5, 5)

    now = [FILES[0], file("b.py", code("beta2"))]
    r = client.post("/embed/plan", json={"projectId": "p2", "files": manifest_body(now)})
    assert r.status_code == 200
    plan = r.json()
    assert (plan["changed"], plan["deleted"], plan["unchanged"]) == (["b.py"], ["c.py"], 1)

    r = client.post("/embed/update", json={"projectId": "p2", "files": [now[1]], "deleted": ["c.py"]})
    assert r.status_code == 200
    body = r.json()
    assert (body["full"], body["filesIndexed"], body["filesRemoved"], body["totalChunks"]) == (False, 1, 1, 2)
    assert "Re-embedded 1 changed files" in body["message"]


def test_api_update_errors(model, monkeypatch):
    r = client.post("/embed/update", json={"projectId": "nope", "files": [], "deleted": []})
    assert r.status_code == 404

    client.post("/embed", json={"projectId": "p3", "files": FILES})
    monkeypatch.setattr(settings, "EMBEDDING_MODEL", "other-model")
    r = client.post("/embed/update", json={"projectId": "p3", "files": [], "deleted": ["a.py"]})
    assert r.status_code == 409

    r = client.post("/embed/update", json={"projectId": "p3", "files": [FILES[0]], "deleted": ["a.py"]})
    assert r.status_code == 400


def test_api_validates_hashes_and_ids(model):
    r = client.post("/embed/plan", json={"projectId": "p4", "files": [{"path": "a.py", "hash": "nothex"}]})
    assert r.status_code == 422
    r = client.post("/embed/plan", json={"projectId": "../x", "files": []})
    assert r.status_code == 422
    dup = manifest_body(FILES[:1]) * 2
    r = client.post("/embed/plan", json={"projectId": "p4", "files": dup})
    assert r.status_code == 400


def test_api_embed_rejects_projects_without_code(model):
    r = client.post("/embed", json={"projectId": "p5", "files": []})
    assert r.status_code == 400
    r = client.post("/embed", json={"projectId": "p5", "files": [file("e.py", "  \n")]})
    assert r.status_code == 400


def test_project_documents_rebuild_files_with_their_line_numbers(model):
    # A long blank stretch in the middle is skipped by the chunker
    content = "\n".join([f"line {i}" for i in range(1, 46)] + [""] * 90 + ["tail 1", "tail 2"])
    files = [file("long.py", content), file("blank.py", "\n\n"), file("a.py", code("alpha"))]
    embedder.rebuild_index("docs", files)

    docs = embedder.project_documents("docs")

    assert set(docs) == {"long.py", "blank.py", "a.py"}
    assert docs["long.py"]["lines"] == content.split("\n")
    assert docs["long.py"]["language"] == "python"
    assert docs["blank.py"]["lines"] == []
    assert docs["a.py"]["lines"] == code("alpha").split("\n")


def test_project_documents_need_an_index(model):
    with pytest.raises(FileNotFoundError):
        embedder.project_documents("missing")
