from pydantic import BaseModel, Field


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
    """Request body for /embed endpoint."""
    project_id: str = Field(alias="projectId")
    files: list[EmbedFileInput]


class EmbedResponse(BaseModel):
    """Response body for /embed endpoint."""
    chunks_processed: int = Field(alias="chunksProcessed")
    project_id: str = Field(alias="projectId")
    message: str

    class Config:
        populate_by_name = True


# ─── Query Schemas ────────────────────────────────────────────

class QueryRequest(BaseModel):
    """Request body for /query endpoint."""
    project_id: str = Field(alias="projectId")
    query: str
    top_k: int = Field(alias="topK", default=5, ge=1, le=20)


class QueryResult(BaseModel):
    """Single result from semantic search."""
    path: str
    content: str
    score: float
    chunk_index: int


class QueryResponse(BaseModel):
    """Response body for /query endpoint."""
    results: list[QueryResult]
    query: str
    project_id: str
