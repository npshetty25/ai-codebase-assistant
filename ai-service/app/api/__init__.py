"""
API Routers for the AI service.
Each file in this package corresponds to an endpoint group.
"""
from .analyze import router as analyze_router
from .embed import router as embed_router
from .query import router as query_router
from .ask import router as ask_router
from .overview import router as overview_router

__all__ = ["analyze_router", "embed_router", "query_router", "ask_router", "overview_router"]
