import logging

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.db.database import get_db
from app.models.models import Project, User
from app.schemas.analysis import AnalyzeRequest, AnalyzeResponse
from app.services.analysis_service import AnalysisService

router = APIRouter(prefix="/analyze", tags=["Analysis"])
analysis_service = AnalysisService()
logger = logging.getLogger(__name__)


@router.post("", response_model=AnalyzeResponse, summary="Analyze Python source code statically")
def analyze_code(
    payload: AnalyzeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not payload.code.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Source code cannot be empty."
        )

    # Project association is authorized server-side. A foreign project, a
    # legacy ownerless project and a missing project are indistinguishable to
    # the caller (404), so project existence is not disclosed.
    if payload.project_id is not None:
        project = (
            db.query(Project)
            .filter(
                Project.id == payload.project_id,
                Project.user_id == current_user.id,
            )
            .first()
        )
        if project is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Project not found.",
            )

    try:
        result = analysis_service.analyze_code(
            payload, db=db, user_id=current_user.id
        )
        return result
    except HTTPException:
        raise
    except Exception:
        logger.exception("Unexpected internal error during static analysis")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An unexpected internal error occurred during static analysis."
        )
