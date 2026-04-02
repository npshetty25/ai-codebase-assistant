"""
AI Codebase Assistant — AI Service
FastAPI application entry point.
"""
import logging
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core import settings
from app.api import analyze_router, embed_router, query_router

# ─── Logging ──────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s │ %(levelname)-7s │ %(name)s │ %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger(__name__)

# ─── App ──────────────────────────────────────────────────────
app = FastAPI(
    title="AI Codebase Assistant — AI Engine",
    description=(
        "Analyzes codebases, generates embeddings, and performs "
        "semantic search over source code."
    ),
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
)

# ─── CORS ─────────────────────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Routers ──────────────────────────────────────────────────
app.include_router(analyze_router, tags=["Analysis"])
app.include_router(embed_router, tags=["Embeddings"])
app.include_router(query_router, tags=["Search"])


# ─── Health Check ─────────────────────────────────────────────
@app.get("/health")
async def health():
    return {
        "status": "healthy",
        "service": "AI Codebase Assistant — AI Engine",
        "version": "1.0.0",
        "embedding_model": settings.EMBEDDING_MODEL,
    }


# ─── Startup Event ───────────────────────────────────────────
@app.on_event("startup")
async def startup():
    logger.info("=" * 50)
    logger.info("🤖 AI Codebase Assistant — AI Engine")
    logger.info(f"📡 Running on {settings.HOST}:{settings.PORT}")
    logger.info(f"🧠 Embedding model: {settings.EMBEDDING_MODEL}")
    logger.info(f"📂 FAISS storage: {settings.FAISS_STORAGE_DIR}")
    logger.info("=" * 50)


# ─── Entry Point ─────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=settings.HOST,
        port=settings.PORT,
        reload=True,
    )
