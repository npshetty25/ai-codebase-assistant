from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# ─── Analyze Schemas ──────────────────────────────────────────

class FileInput(BaseModel):
    """A single source file."""
    filename: str
    path: str
    content: str
    language: str = "plaintext"


class AnalyzeRequest(BaseModel):
    """Request body for /analyze endpoint."""
    files: list[FileInput]
    project_name: str = Field(alias="projectName", default="Untitled")


class LanguageBreakdown(BaseModel):
    language: str
    file_count: int
    line_count: int
    percentage: float


class AnalyzeResponse(BaseModel):
    """Response body for /analyze endpoint."""
    summary: str
    languages: dict[str, int]
    language_breakdown: list[LanguageBreakdown]
    total_files: int
    total_lines: int
    structure: list[str]
    avg_file_size_lines: float


# ─── Embed Schemas ────────────────────────────────────────────

PROJECT_ID = r"^[A-Za-z0-9_-]{1,64}$"
SHA256_HEX = r"^[0-9a-f]{64}$"


class EmbedFileInput(BaseModel):
    """A file to be chunked and embedded.

    hash is the SHA-256 (hex) of content; it is computed here when missing.
    """
    path: str = Field(min_length=1, max_length=1024)
    content: str
    language: str = "plaintext"
    hash: str | None = Field(default=None, pattern=SHA256_HEX)


class EmbedRequest(BaseModel):
    """Request body for /embed endpoint (rebuilds the whole index).

    project_id becomes a file name on disk, so only safe characters are allowed.
    """
    project_id: str = Field(alias="projectId", pattern=PROJECT_ID)
    files: list[EmbedFileInput]


class EmbedResponse(BaseModel):
    """Response body for /embed and /embed/update."""
    model_config = ConfigDict(populate_by_name=True)

    project_id: str = Field(alias="projectId")
    message: str
    # True if the whole index was rebuilt, False if only some files changed
    full: bool
    files_indexed: int = Field(alias="filesIndexed")
    files_removed: int = Field(alias="filesRemoved")
    chunks_added: int = Field(alias="chunksAdded")
    chunks_removed: int = Field(alias="chunksRemoved")
    # Chunks in the index after the update (kept as chunksProcessed for older callers)
    total_chunks: int = Field(alias="totalChunks")
    chunks_processed: int = Field(alias="chunksProcessed")


class ManifestEntry(BaseModel):
    """A file's path and the hash of its current content."""
    path: str = Field(min_length=1, max_length=1024)
    hash: str = Field(pattern=SHA256_HEX)


class EmbedPlanRequest(BaseModel):
    """Request body for /embed/plan: every file the project has now."""
    project_id: str = Field(alias="projectId", pattern=PROJECT_ID)
    files: list[ManifestEntry]


class EmbedPlanResponse(BaseModel):
    """Which files must be sent to /embed/update.

    With full=True there is no usable index: send everything to /embed.
    """
    full: bool
    reason: str | None = None
    added: list[str]
    changed: list[str]
    deleted: list[str]
    unchanged: int


class EmbedUpdateRequest(BaseModel):
    """Request body for /embed/update: added or changed files, and deleted paths."""
    project_id: str = Field(alias="projectId", pattern=PROJECT_ID)
    files: list[EmbedFileInput] = Field(default_factory=list)
    deleted: list[str] = Field(default_factory=list)


# ─── Query Schemas ────────────────────────────────────────────

class QueryRequest(BaseModel):
    """Request body for /query endpoint."""
    project_id: str = Field(alias="projectId", pattern=PROJECT_ID)
    query: str = Field(min_length=1, max_length=2000)
    top_k: int = Field(alias="topK", default=5, ge=1, le=20)


class QueryResult(BaseModel):
    """Single result from semantic search."""
    path: str
    content: str
    score: float
    chunk_index: int
    start_line: int
    end_line: int
    language: str


class QueryResponse(BaseModel):
    """Response body for /query endpoint."""
    results: list[QueryResult]
    query: str
    project_id: str


# ─── Ask (RAG) Schemas ────────────────────────────────────────

class HistoryTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=20000)


class AskRequest(BaseModel):
    """Request body for /ask endpoint."""
    project_id: str = Field(alias="projectId", pattern=PROJECT_ID)
    project_name: str = Field(alias="projectName", default="Untitled")
    question: str = Field(min_length=1, max_length=4000)
    history: list[HistoryTurn] = Field(default_factory=list, max_length=20)
    top_k: int = Field(alias="topK", default=8, ge=1, le=20)
    # Research with tools over several steps (only /ask/stream)
    agent: bool = False


class AskSource(BaseModel):
    path: str
    start_line: int
    end_line: int
    score: float


class AskResponse(BaseModel):
    """Response body for /ask endpoint."""
    answer: str
    sources: list[AskSource]
    model: str


class OverviewFile(BaseModel):
    path: str = Field(min_length=1, max_length=1000)
    content: str = Field(max_length=200_000)


class OverviewRequest(BaseModel):
    """Request body for /overview/stream."""
    project_name: str = Field(alias="projectName", default="Untitled", max_length=200)
    language: str = Field(default="", max_length=100)
    tree: list[str] = Field(default_factory=list, max_length=20_000)
    files: list[OverviewFile] = Field(default_factory=list, max_length=80)
