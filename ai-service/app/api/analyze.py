"""
/analyze endpoint.
Accepts code files and returns a structured summary of the codebase.
"""
import logging
from fastapi import APIRouter, HTTPException
from app.models import AnalyzeRequest, AnalyzeResponse
from app.services import analyze_codebase

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/analyze", response_model=AnalyzeResponse)
async def analyze(request: AnalyzeRequest):
    """
    Analyze a codebase and return a structured summary.

    - **files**: List of source code files with content
    - **projectName**: Name of the project being analyzed
    """
    try:
        if not request.files:
            raise HTTPException(
                status_code=400,
                detail="No files provided for analysis.",
            )

        result = analyze_codebase(request.files, request.project_name)
        return result

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Analysis failed: {e}", exc_info=True)
        raise HTTPException(
            status_code=500,
            detail=f"Analysis failed: {str(e)}",
        )
