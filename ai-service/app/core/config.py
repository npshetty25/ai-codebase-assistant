import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()


class Settings:
    """Centralized configuration for the AI service."""

    # Server
    HOST: str = os.getenv("AI_SERVICE_HOST", "0.0.0.0")
    PORT: int = int(os.getenv("AI_SERVICE_PORT", "8000"))

    # Embedding model
    EMBEDDING_MODEL: str = os.getenv("EMBEDDING_MODEL", "all-MiniLM-L6-v2")

    # FAISS storage
    FAISS_STORAGE_DIR: Path = Path(
        os.getenv("FAISS_STORAGE_DIR", "./storage/faiss_indexes")
    )

    # Chunking
    CHUNK_SIZE: int = int(os.getenv("CHUNK_SIZE", "512"))
    CHUNK_OVERLAP: int = int(os.getenv("CHUNK_OVERLAP", "64"))

    # OpenAI (optional)
    OPENAI_API_KEY: str | None = os.getenv("OPENAI_API_KEY")
    OPENAI_EMBEDDING_MODEL: str = os.getenv(
        "OPENAI_EMBEDDING_MODEL", "text-embedding-3-small"
    )

    def __init__(self):
        # Ensure storage directories exist
        self.FAISS_STORAGE_DIR.mkdir(parents=True, exist_ok=True)


settings = Settings()
