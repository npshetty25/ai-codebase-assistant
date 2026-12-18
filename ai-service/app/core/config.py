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

    # Where search indexes are kept. With MONGO_URI set they go into MongoDB
    # (needed on hosts whose disk is wiped on restart, like free Render);
    # otherwise into one JSON file per project in INDEX_STORAGE_DIR.
    MONGO_URI: str = os.getenv("MONGO_URI", "")
    INDEX_STORAGE_DIR: Path = Path(os.getenv("INDEX_STORAGE_DIR", "./storage/indexes"))

    # Chunking, measured in LINES of code. Small chunks keep search results precise.
    CHUNK_SIZE: int = int(os.getenv("CHUNK_SIZE", "40"))
    CHUNK_OVERLAP: int = int(os.getenv("CHUNK_OVERLAP", "8"))

    # Language model (question answering, overviews, deep research). Any
    # OpenAI-compatible chat completions API works; the default is Groq's free
    # tier. Get a free key at https://console.groq.com/keys.
    LLM_BASE_URL: str = os.getenv("LLM_BASE_URL", "https://api.groq.com/openai/v1")
    LLM_API_KEY: str = os.getenv("LLM_API_KEY") or os.getenv("GROQ_API_KEY", "")
    LLM_MODEL: str = os.getenv("LLM_MODEL", "openai/gpt-oss-120b")
    # Longest reply, reasoning included
    LLM_MAX_TOKENS: int = int(os.getenv("LLM_MAX_TOKENS", "4096"))
    # low / medium / high for reasoning models such as gpt-oss; empty = don't send
    LLM_REASONING_EFFORT: str = os.getenv("LLM_REASONING_EFFORT", "low")
    # Roughly how much text (characters) one request may send. Sized for
    # Groq's free tier (about 8,000 tokens per minute); raise it on a paid plan.
    LLM_CONTEXT_CHARS: int = int(os.getenv("LLM_CONTEXT_CHARS", "20000"))


settings = Settings()
