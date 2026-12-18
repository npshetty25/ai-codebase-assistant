"""
AI Codebase Assistant — AI Service
FastAPI application entry point.
"""
import hmac
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.core import settings
from app.api import analyze_router, embed_router, query_router, ask_router, overview_router

# ─── Logging ──────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s │ %(levelname)-7s │ %(name)s │ %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger(__name__)


# ─── Startup ─────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info("=" * 50)
    logger.info("🤖 AI Codebase Assistant — AI Engine")
    logger.info(f"📡 Running on {settings.HOST}:{settings.PORT}")
    logger.info(f"🧠 Embedding model: {settings.EMBEDDING_MODEL}")
    logger.info(f"💬 Language model: {settings.LLM_MODEL} at {settings.LLM_BASE_URL}")
    if not settings.LLM_API_KEY:
        logger.warning("GROQ_API_KEY (or LLM_API_KEY) is not set: questions and overviews will fail.")
    logger.info(f"📂 FAISS storage: {settings.FAISS_STORAGE_DIR}")
    if not settings.INTERNAL_TOKEN:
        logger.warning("AI_SERVICE_TOKEN is not set: this service accepts unauthenticated requests.")
    logger.info("=" * 50)
    yield


# ─── Internal auth ───────────────────────────────────────────
async def require_internal_token(x_internal_token: str | None = Header(default=None)):
    """Only the Node server should call this service. When AI_SERVICE_TOKEN is
    set, every request must carry it in the X-Internal-Token header."""
    if not settings.INTERNAL_TOKEN:
        return
    if not x_internal_token or not hmac.compare_digest(x_internal_token, settings.INTERNAL_TOKEN):
        raise HTTPException(status_code=401, detail="Invalid internal token.")


# ─── App ──────────────────────────────────────────────────────
app = FastAPI(
    title="AI Codebase Assistant — AI Engine",
    description=(
        "Analyzes codebases, generates embeddings, performs semantic search "
        "over source code, and answers questions about it with a language model."
    ),
    version="1.1.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

# ─── CORS ─────────────────────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Routers ──────────────────────────────────────────────────
protected = [Depends(require_internal_token)]
app.include_router(analyze_router, tags=["Analysis"], dependencies=protected)
app.include_router(embed_router, tags=["Embeddings"], dependencies=protected)
app.include_router(query_router, tags=["Search"], dependencies=protected)
app.include_router(ask_router, tags=["Q&A"], dependencies=protected)
app.include_router(overview_router, tags=["Overview"], dependencies=protected)


# ─── Health Check ─────────────────────────────────────────────
@app.get("/health")
async def health():
    return {
        "status": "healthy",
        "service": "AI Codebase Assistant — AI Engine",
        "version": "1.1.0",
        "embedding_model": settings.EMBEDDING_MODEL,
        "llm_model": settings.LLM_MODEL,
    }


# ─── Entry Point ─────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=settings.HOST,
        port=settings.PORT,
        reload=True,
    )
