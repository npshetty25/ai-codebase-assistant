import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()


class Settings:
    """Centralized configuration for the AI service."""

    # Server
    HOST: str = os.getenv("AI_SERVICE_HOST", "0.0.0.0")
    PORT: int = int(os.getenv("AI_SERVICE_PORT", "8000"))

    # Shared secret the Node server sends in X-Internal-Token.
    # If empty, requests are not checked (local development only).
    INTERNAL_TOKEN: str = os.getenv("AI_SERVICE_TOKEN", "")

    # Origins allowed to call this service from a browser (comma-separated)
    CORS_ORIGINS: list[str] = [
        o.strip()
        for o in os.getenv("CORS_ORIGINS", "http://localhost:5000").split(",")
        if o.strip()
    ]

    # Embedding model
    EMBEDDING_MODEL: str = os.getenv("EMBEDDING_MODEL", "all-MiniLM-L6-v2")

    # FAISS storage
    FAISS_STORAGE_DIR: Path = Path(
        os.getenv("FAISS_STORAGE_DIR", "./storage/faiss_indexes")
    )

    # Chunking, measured in LINES of code. Small chunks keep search precise:
    # the default embedding model only reads ~256 tokens per chunk.
    CHUNK_SIZE: int = int(os.getenv("CHUNK_SIZE", "40"))
    CHUNK_OVERLAP: int = int(os.getenv("CHUNK_OVERLAP", "8"))

    # Claude (question answering). The API key is read by the Anthropic SDK
    # from ANTHROPIC_API_KEY.
    CLAUDE_MODEL: str = os.getenv("CLAUDE_MODEL", "claude-opus-5-5")
    CLAUDE_EFFORT: str = os.getenv("CLAUDE_EFFORT", "medium")
    CLAUDE_MAX_TOKENS: int = int(os.getenv("CLAUDE_MAX_TOKENS", "16000"))

    def __init__(self):
        # Ensure storage directories exist
        self.FAISS_STORAGE_DIR.mkdir(parents=True, exist_ok=True)


settings = Settings()
