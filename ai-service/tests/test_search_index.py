"""Keyword search index: search quality, incremental updates, stores and the /embed API."""
import hashlib
import json
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from app.core import settings
from app.main import app
from app.services import index_store, search_index
from app.services.search_index import query_terms, tokenize


@pytest.fixture
def store(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    s = index_store.FileStore(tmp_path)
    index_store.set_store(s)
    search_index.clear_cache()
    yield s
    search_index.clear_cache()
    index_store.set_store(None)


def code(name: str, lines: int = 10) -> str:
    return "\n".join(f"def {name}_{i}(): return {i}" for i in range(lines))


def file(path: str, content: str, language: str = "python") -> dict:
    return {"path": path, "content": content, "language": language}


def manifest(files: list[dict]) -> dict:
    return {f["path"]: search_index.content_hash(f["content"]) for f in files}


def paths_in(results) -> set[str]:
    return {r["path"] for r in results}


def search_all(project_id: str) -> list[dict]:
    return search_index.search_code(project_id, "anything", top_k=1000)


FILES = [file("a.py", code("alpha")), file("b.py", code("beta")), file("c.py", code("gamma", 100))]


# ─── Words ────────────────────────────────────────────────────


def test_identifiers_are_split_into_words():
    assert tokenize("getUserToken") == ["get", "user", "token", "getusertoken"]
    assert tokenize("MAX_RETRY_COUNT") == ["max", "retry", "count", "maxretrycount"]
    assert tokenize("parseHTTPResponse") == ["parse", "http", "response", "parsehttpresponse"]
    assert tokenize("tokens") == ["token"]  # plural dropped
    assert tokenize("class") == ["class"]  # but not from "ss"


def test_questions_keep_only_meaningful_words():
    assert query_terms("How does the login work in this project?") == ["login"]
    assert query_terms("Where are passwords hashed?") == ["password", "hashed"]


# ─── Search quality ───────────────────────────────────────────


APP = [
    file("README.md", "# Shop\nA small web shop with carts and checkout.", "markdown"),
    file("src/auth.ts", "export function login(email, password) {\n  return bcrypt.compare(password, user.hash);\n}", "typescript"),
    file("src/userToken.ts", "export function getUserToken(req) {\n  return req.headers.authorization;\n}", "typescript"),
    file("src/upload.ts", "export function handle(req) {\n  const zip = req.file;\n  extract(zip);\n}", "typescript"),
    file("src/cart.ts", "export function addItem(cart, item) {\n  cart.items.push(item);\n}", "typescript"),
]


def test_finds_code_by_question(store):
    search_index.rebuild_index("app", APP)
    top = search_index.search_code("app", "How does the login check the password?", top_k=1)
    assert top[0]["path"] == "src/auth.ts"
    assert 0 < top[0]["score"] < 1


def test_finds_split_identifiers(store):
    search_index.rebuild_index("app", APP)
    top = search_index.search_code("app", "user token", top_k=1)
    assert top[0]["path"] == "src/userToken.ts"


def test_matches_longer_and_shorter_forms(store):
    search_index.rebuild_index("app", APP)
    # Asked "auth": the file named auth (exact) and the one saying "authorization" (prefix)
    top = search_index.search_code("app", "auth", top_k=2)
    assert [r["path"] for r in top] == ["src/auth.ts", "src/userToken.ts"]
    assert top[0]["score"] > top[1]["score"] > 0
    # Asked "authentication": "auth" is a shorter form of it
    assert search_index.search_code("app", "authentication", top_k=1)[0]["path"] == "src/auth.ts"


def test_file_names_count(store):
    search_index.rebuild_index("app", APP)
    # "upload" only appears in the path
    assert search_index.search_code("app", "upload", top_k=1)[0]["path"] == "src/upload.ts"


def test_vague_questions_still_get_a_starting_point(store):
    search_index.rebuild_index("app", APP)
    results = search_index.search_code("app", "What does this project do?", top_k=3)
    assert len(results) == 3
    assert results[0]["path"] == "README.md"
    assert results[0]["score"] == 0.0


def test_matches_come_before_fillers(store):
    search_index.rebuild_index("app", APP)
    results = search_index.search_code("app", "cart item", top_k=4)
    assert results[0]["path"] == "src/cart.ts"
    assert results[0]["score"] > 0
    assert len({(r["path"], r["chunk_index"]) for r in results}) == 4  # no duplicates


# ─── Incremental updates ──────────────────────────────────────


def test_content_hash_is_sha256_hex():
    assert search_index.content_hash("hi") == hashlib.sha256(b"hi").hexdigest()


def test_plan_without_index_is_full(store):
    plan = search_index.plan_update("p1", manifest(FILES))
    assert plan["full"] is True
    assert plan["added"] == ["a.py", "b.py", "c.py"]


def test_plan_after_rebuild_has_nothing_to_do(store):
    result = search_index.rebuild_index("p1", FILES)
    assert result["full"] is True
    assert result["total_chunks"] == 1 + 1 + 3  # c.py: 100 lines -> 3 chunks
    plan = search_index.plan_update("p1", manifest(FILES))
    assert plan == {"full": False, "reason": None, "added": [], "changed": [], "deleted": [], "unchanged": 3}


def test_plan_finds_added_changed_and_deleted(store):
    search_index.rebuild_index("p1", FILES)
    now = [file("a.py", code("alpha")), file("b.py", code("beta2")), file("d.py", code("delta"))]
    plan = search_index.plan_update("p1", manifest(now))
    assert plan["full"] is False
    assert (plan["added"], plan["changed"], plan["deleted"], plan["unchanged"]) == (
        ["d.py"], ["b.py"], ["c.py"], 1,
    )


def test_update_changes_only_the_given_files(store):
    search_index.rebuild_index("p1", FILES)
    result = search_index.update_index(
        "p1", [file("b.py", code("beta2")), file("d.py", code("delta"))], deleted=["c.py"]
    )
    assert result == {
        "full": False, "files_indexed": 2, "files_removed": 1,
        "chunks_added": 2, "chunks_removed": 1 + 3, "total_chunks": 3,
    }
    results = search_all("p1")
    assert paths_in(results) == {"a.py", "b.py", "d.py"}
    b = next(r for r in results if r["path"] == "b.py")
    assert "beta2_0" in b["content"]
    assert search_index.search_code("p1", "beta2", top_k=1)[0]["path"] == "b.py"


def test_update_is_seen_by_searches_and_survives_reload(store):
    search_index.rebuild_index("p1", FILES)
    search_all("p1")  # cache the old index
    search_index.update_index("p1", [], deleted=["a.py"])
    assert "a.py" not in paths_in(search_all("p1"))

    search_index.clear_cache()  # as after a restart
    assert paths_in(search_all("p1")) == {"b.py", "c.py"}
    plan = search_index.plan_update("p1", manifest(FILES[1:]))
    assert (plan["full"], plan["unchanged"]) == (False, 2)


def test_blank_files_count_as_indexed(store):
    files = FILES + [file("empty.py", "\n\n")]
    search_index.rebuild_index("p1", files)
    plan = search_index.plan_update("p1", manifest(files))
    assert plan["added"] == [] and plan["unchanged"] == 4


def test_settings_change_forces_full_rebuild(store, monkeypatch):
    search_index.rebuild_index("p1", FILES)
    monkeypatch.setattr(settings, "CHUNK_SIZE", 20)
    plan = search_index.plan_update("p1", manifest(FILES))
    assert plan["full"] is True and "chunk or search settings" in plan["reason"]
    with pytest.raises(search_index.IndexOutOfDate):
        search_index.update_index("p1", [], deleted=["a.py"])


def test_older_format_is_rebuilt(store, tmp_path):
    (tmp_path / "old1.json").write_text(json.dumps({"version": 2, "settings": {}, "files": {}}))
    plan = search_index.plan_update("old1", {"old.py": search_index.content_hash("x = 1")})
    assert plan["full"] is True and "format" in plan["reason"]
    with pytest.raises(search_index.IndexOutOfDate):
        search_index.update_index("old1", [], deleted=[])
    search_index.rebuild_index("old1", [file("old.py", "x = 1")])
    assert search_index.plan_update("old1", {"old.py": search_index.content_hash("x = 1")})["full"] is False


def test_update_without_index_raises(store):
    with pytest.raises(FileNotFoundError):
        search_index.update_index("nothing", [], deleted=[])


def test_delete_removes_the_index_and_cache(store, tmp_path):
    search_index.rebuild_index("p1", FILES)
    search_all("p1")
    assert search_index.delete_index("p1") is True
    assert not list(tmp_path.glob("p1.*"))
    assert search_index.delete_index("p1") is False
    with pytest.raises(FileNotFoundError):
        search_all("p1")


def test_ids_that_look_like_paths_are_refused(store):
    with pytest.raises(ValueError):
        search_index.search_code("../x", "a")


def test_project_documents_rebuild_files_with_their_line_numbers(store):
    # A long blank stretch in the middle is skipped by the chunker
    content = "\n".join([f"line {i}" for i in range(1, 46)] + [""] * 90 + ["tail 1", "tail 2"])
    files = [file("long.py", content), file("blank.py", "\n\n"), file("a.py", code("alpha"))]
    search_index.rebuild_index("docs", files)

    docs = search_index.project_documents("docs")

    assert set(docs) == {"long.py", "blank.py", "a.py"}
    assert docs["long.py"]["lines"] == content.split("\n")
    assert docs["long.py"]["language"] == "python"
    assert docs["blank.py"]["lines"] == []
    assert docs["a.py"]["lines"] == code("alpha").split("\n")


def test_project_documents_need_an_index(store):
    with pytest.raises(FileNotFoundError):
        search_index.project_documents("missing")


# ─── MongoDB store (needs a database: set TEST_MONGO_URI) ─────


@pytest.mark.skipif(not os.getenv("TEST_MONGO_URI"), reason="TEST_MONGO_URI not set")
def test_mongo_store_round_trip(monkeypatch):
    monkeypatch.setattr(settings, "INTERNAL_TOKEN", "")
    mongo = index_store.MongoStore(os.environ["TEST_MONGO_URI"])
    index_store.set_store(mongo)
    search_index.clear_cache()
    pid = "t" + uuid.uuid4().hex[:12]
    try:
        search_index.rebuild_index(pid, FILES)
        search_index.update_index(pid, [file("b.py", code("beta2"))], deleted=["c.py"])
        search_index.clear_cache()  # read back from the database
        assert paths_in(search_all(pid)) == {"a.py", "b.py"}
        assert search_index.search_code(pid, "beta2", top_k=1)[0]["path"] == "b.py"
        plan = search_index.plan_update(pid, manifest([FILES[0], file("b.py", code("beta2"))]))
        assert (plan["full"], plan["unchanged"]) == (False, 2)
        search_index.rebuild_index(pid, FILES[:1])
        assert mongo.files.count_documents({"project": pid}) == 1
    finally:
        assert search_index.delete_index(pid) is True
        assert mongo.load(pid) is None
        search_index.clear_cache()
        index_store.set_store(None)


# ─── API ──────────────────────────────────────────────────────


client = TestClient(app)


def manifest_body(files):
    return [{"path": p, "hash": h} for p, h in manifest(files).items()]


def test_api_plan_update_round_trip(store):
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
    assert "Re-indexed 1 changed files" in body["message"]

    r = client.post("/query", json={"projectId": "p2", "query": "beta2", "topK": 1})
    assert r.status_code == 200
    assert r.json()["results"][0]["path"] == "b.py"


def test_api_update_errors(store, monkeypatch):
    r = client.post("/embed/update", json={"projectId": "nope", "files": [], "deleted": []})
    assert r.status_code == 404

    client.post("/embed", json={"projectId": "p3", "files": FILES})
    monkeypatch.setattr(settings, "CHUNK_OVERLAP", 3)
    r = client.post("/embed/update", json={"projectId": "p3", "files": [], "deleted": ["a.py"]})
    assert r.status_code == 409

    r = client.post("/embed/update", json={"projectId": "p3", "files": [FILES[0]], "deleted": ["a.py"]})
    assert r.status_code == 400


def test_api_validates_hashes_and_ids(store):
    r = client.post("/embed/plan", json={"projectId": "p4", "files": [{"path": "a.py", "hash": "nothex"}]})
    assert r.status_code == 422
    r = client.post("/embed/plan", json={"projectId": "../x", "files": []})
    assert r.status_code == 422
    dup = manifest_body(FILES[:1]) * 2
    r = client.post("/embed/plan", json={"projectId": "p4", "files": dup})
    assert r.status_code == 400


def test_api_embed_rejects_projects_without_code(store):
    r = client.post("/embed", json={"projectId": "p5", "files": []})
    assert r.status_code == 400
    r = client.post("/embed", json={"projectId": "p5", "files": [file("e.py", "  \n")]})
    assert r.status_code == 400


def test_api_query_without_index_is_404(store):
    r = client.post("/query", json={"projectId": "none", "query": "x"})
    assert r.status_code == 404
