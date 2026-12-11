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

class EmbedFileInput(BaseModel):
    """A file to be chunked and embedded."""
    path: str
    content: str
    language: str = "plaintext"


class EmbedRequest(BaseModel):
    """Request body for /embed endpoint.

    project_id becomes a file name on disk, so only safe characters are allowed.
    """
    project_id: str = Field(alias="projectId", pattern=r"^[A-Za-z0-9_-]{1,64}$")
    files: list[EmbedFileInput]


class EmbedResponse(BaseModel):
    """Response body for /embed endpoint."""
    model_config = ConfigDict(populate_by_name=True)

    chunks_processed: int = Field(alias="chunksProcessed")
    project_id: str = Field(alias="projectId")
    message: str


# ─── Query Schemas ────────────────────────────────────────────

class QueryRequest(BaseModel):
    """Request body for /query endpoint."""
    project_id: str = Field(alias="projectId", pattern=r"^[A-Za-z0-9_-]{1,64}$")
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
    project_id: str = Field(alias="projectId", pattern=r"^[A-Za-z0-9_-]{1,64}$")
    project_name: str = Field(alias="projectName", default="Untitled")
    question: str = Field(min_length=1, max_length=4000)
    history: list[HistoryTurn] = Field(default_factory=list, max_length=20)
    top_k: int = Field(alias="topK", default=8, ge=1, le=20)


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
