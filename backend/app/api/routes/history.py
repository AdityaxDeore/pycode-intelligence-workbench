import logging
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session
from sqlalchemy import desc

from app.db.database import get_db
from app.models.models import AnalysisResult, CodeSubmission
from app.schemas.provenance import parse_stored_provenance
from app.schemas.project import (
    HistoryItemResponse,
    HistoryDetailResponse,
    HistoryCompareRequest,
    HistoryComparisonResponse,
)
from app.services.comparison_service import ComparisonService

router = APIRouter(prefix="/history", tags=["History"])
logger = logging.getLogger(__name__)


@router.get("", response_model=List[HistoryItemResponse], summary="Retrieve analysis history")
def get_history(
    limit: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    results = (
        db.query(AnalysisResult)
        .join(CodeSubmission, AnalysisResult.submission_id == CodeSubmission.id)
        .order_by(desc(AnalysisResult.created_at))
        .limit(limit)
        .all()
    )

    items = []
    for r in results:
        sub = r.submission
        snippet = (sub.code[:120] + "...") if sub and len(sub.code) > 120 else (sub.code if sub else "")
        items.append(
            HistoryItemResponse(
                id=r.id,
                submission_id=r.submission_id,
                title=sub.title if sub else "Untitled",
                code_snippet=snippet,
                time_complexity=r.time_complexity,
                space_complexity=r.space_complexity,
                confidence=r.confidence,
                created_at=r.created_at,
            )
        )
    return items


@router.post("/compare", response_model=HistoryComparisonResponse, summary="Compare two historical analysis runs")
def compare_history_records(
    request: HistoryCompareRequest,
    db: Session = Depends(get_db),
):
    base_result = (
        db.query(AnalysisResult)
        .filter(AnalysisResult.submission_id == request.base_submission_id)
        .first()
    )
    if not base_result:
        base_result = db.query(AnalysisResult).filter(AnalysisResult.id == request.base_submission_id).first()

    if not base_result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Base analysis record '{request.base_submission_id}' not found.",
        )

    target_result = (
        db.query(AnalysisResult)
        .filter(AnalysisResult.submission_id == request.target_submission_id)
        .first()
    )
    if not target_result:
        target_result = db.query(AnalysisResult).filter(AnalysisResult.id == request.target_submission_id).first()

    if not target_result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Target analysis record '{request.target_submission_id}' not found.",
        )

    return ComparisonService.compare_records(base_result, target_result)


@router.get("/compare", response_model=HistoryComparisonResponse, summary="Compare two historical analysis runs via query parameters")
def compare_history_records_get(
    base_id: str,
    target_id: str,
    db: Session = Depends(get_db),
):
    return compare_history_records(
        HistoryCompareRequest(base_submission_id=base_id, target_submission_id=target_id),
        db=db,
    )


@router.get("/{submission_id}", response_model=HistoryDetailResponse, summary="Retrieve detailed past analysis")
def get_history_detail(submission_id: str, db: Session = Depends(get_db)):
    result = (
        db.query(AnalysisResult)
        .filter(AnalysisResult.submission_id == submission_id)
        .first()
    )
    if not result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Analysis result not found."
        )

    sub = result.submission
    provenance, provenance_present = parse_stored_provenance(result.provenance)
    if provenance_present and provenance is None:
        logger.warning(
            "Ignoring malformed or schema-incompatible provenance metadata for submission_id=%s",
            submission_id,
        )

    return HistoryDetailResponse(
        id=result.id,
        submission_id=result.submission_id,
        title=sub.title if sub else "Untitled",
        code=sub.code if sub else "",
        time_complexity=result.time_complexity,
        space_complexity=result.space_complexity,
        confidence=result.confidence,
        complexity_reasoning=result.complexity_reasoning,
        statistics=result.statistics,
        structure=result.structure,
        graph_data=result.graph_data,
        detected_patterns=result.detected_patterns,
        optimization_suggestions=result.optimization_suggestions,
        comparison_snapshot=result.comparison_snapshot,
        provenance=provenance,
        created_at=result.created_at,
    )


@router.delete("/{submission_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete an analysis record")
def delete_history_item(submission_id: str, db: Session = Depends(get_db)):
    submission = (
        db.query(CodeSubmission)
        .filter(CodeSubmission.id == submission_id)
        .first()
    )
    if not submission:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Submission not found."
        )
    db.delete(submission)
    db.commit()
    return None
